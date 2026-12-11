// A. REQUIRED MODULES AND SERVER SETTINGS

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const PORT = Number(process.env.PORT) || 4173;
const COBOL_PROGRAM = path.join(__dirname, 'backend', 'shop');
const COBOL_FIX = 'Run npm run build:cobol. If cobc is missing, rebuild the Codespace container or install GnuCOBOL.';
const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
};

// B. MOVIE CATALOG AND PRODUCT GENERATION

const movies = [
  { code: 'WER', name: 'Werwulf', tier: 'I', basePriceCents: 15000 },
  { code: 'RSD', name: 'Resident Evil', tier: 'I', basePriceCents: 15000 },
  { code: 'BCK', name: 'Backrooms', tier: 'I', basePriceCents: 15000 },
  { code: 'PHM', name: 'Project Hail Mary', tier: 'II', basePriceCents: 20000 },
  { code: 'OBS', name: 'Obsession', tier: 'II', basePriceCents: 20000 },
  { code: 'ODY', name: 'The Odyssey', tier: 'III', basePriceCents: 25000 },
  { code: 'BND', name: 'Spider-Man: Brand New Day', tier: 'III', basePriceCents: 25000 },
  { code: 'DMS', name: 'Avengers: Doomsday', tier: 'III', basePriceCents: 25000 },
  { code: 'DTH', name: 'Dune: Part Three', tier: 'III', basePriceCents: 25000 },
  { code: 'TFV', name: 'Toy Story 5', tier: 'III', basePriceCents: 25000 },
];
const variantNames = ['Variant A', 'Variant B', 'Variant C'];
const startingProducts = movies.flatMap((movie) =>
  variantNames.map((variant, index) => {
    const variantNumber = index + 1;
    return {
      id: `${movie.code}-${variantNumber}`,
      name: movie.name,
      variant,
      tier: movie.tier,
      basePriceCents: movie.basePriceCents,
      priceCents: movie.basePriceCents,
      stock: 20,
      image: `/assets/posters/${movie.code}-${variantNumber}.webp`,
    };
  }),
);

// C. INITIAL INVENTORY AND CHECKOUT QUEUE

let products = startingProducts.map((product) => ({ ...product }));
// Serialize checkout and reset so each operation uses the stock left by the previous one.
let checkoutQueue = Promise.resolve();

// D. JSON RESPONSES

function sendJson(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

// E. RUN THE COBOL EXECUTABLE

// Return COBOL's standard output on success; reject if it cannot start or exits with an error.
function runCobol(args = [], input = '') {
  return new Promise((resolve, reject) => {
    const process = spawn(COBOL_PROGRAM, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';

    process.stdout.setEncoding('utf8');
    process.stderr.setEncoding('utf8');
    process.stdout.on('data', (chunk) => { stdout += chunk; });
    process.stderr.on('data', (chunk) => { stderr += chunk; });
    process.on('error', reject);
    process.on('close', (code) => {
      if (code === 0) {
        resolve(stdout.trim());
        return;
      }
      const error = new Error(stderr.trim() || `COBOL process exited with code ${code}.`);
      error.stdout = stdout.trim();
      reject(error);
    });
    process.stdin.end(input);
  });
}

// F. READ AND VALIDATE INCOMING JSON

// Read bounded JSON request bodies and report malformed input as a client error.
async function readJson(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 16_384) {
      throw Object.assign(new Error('Request body is too large.'), { status: 413 });
    }
  }
  try {
    return JSON.parse(body);
  } catch {
    throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 });
  }
}

// G. CHECKOUT QUEUE AND INVENTORY RESET

// Queue operations in order; keep the queue usable even when one checkout fails.
function checkout(body) {
  const operation = checkoutQueue.then(() => performCheckout(body));
  checkoutQueue = operation.catch(() => {});
  return operation;
}

// Reset is queued with checkout so it cannot overwrite stock during an order.
function resetInventory() {
  const operation = checkoutQueue.then(() => {
    products = startingProducts.map((product) => ({ ...product }));
    return products;
  });
  checkoutQueue = operation.catch(() => {});
  return operation;
}

// H. CHECKOUT INPUT VALIDATION

async function performCheckout(body) {
  if (!body || !Array.isArray(body.items) || body.items.length === 0) {
    return { status: 400, body: { error: 'Send an items array to place an order.' } };
  }

  // Node prepares receipt line prices with the same size factors used by COBOL.
  // COBOL calculates the authoritative order total and checks stock.
  const sizeNames = { small: 'Small', medium: 'Medium', large: 'Large' };
  const sizePriceFactors = {
    small: { numerator: 1, denominator: 1 },
    medium: { numerator: 3, denominator: 2 },
    large: { numerator: 2, denominator: 1 },
  };
  const quantities = new Map(products.map((product) => [product.id, {
    small: 0,
    medium: 0,
    large: 0,
  }]));
  const selectedItems = [];
  const seenSelections = new Set();
  // Validate each poster-and-size line before sending quantities to COBOL.
  for (const item of body.items) {
    if (!item || typeof item.productId !== 'string' || !Number.isSafeInteger(item.quantity)
        || !Object.hasOwn(sizeNames, item.sizeId)) {
      return { status: 400, body: { error: 'Each item needs a productId, sizeId, and integer quantity.' } };
    }
    const product = products.find((candidate) => candidate.id === item.productId);
    if (!product) {
      return { status: 400, body: { error: `Unknown product: ${item.productId}.` } };
    }
    if (item.quantity <= 0 || item.quantity > 999_999) {
      return { status: 400, body: { error: 'Quantity must be between 1 and 999999.' } };
    }
    const selectionKey = `${item.productId}|${item.sizeId}`;
    if (seenSelections.has(selectionKey)) {
      return { status: 400, body: { error: 'Each poster and size may appear only once in an order.' } };
    }
    seenSelections.add(selectionKey);
    quantities.get(item.productId)[item.sizeId] = item.quantity;
    selectedItems.push({ product, sizeId: item.sizeId, quantity: item.quantity });
  }

  // Keep catalog order, prices, and stock within the fixed fields accepted by COBOL.
  if (products.length !== 30 || products.some((product, index) =>
    product.id !== startingProducts[index]?.id
    || !Number.isSafeInteger(product.basePriceCents)
    || product.basePriceCents < 0 || product.basePriceCents > 99_999_999
    || !Number.isSafeInteger(product.stock) || product.stock < 0 || product.stock > 999_999)) {
    return { status: 500, body: { error: 'The server poster catalog is invalid or out of order.' } };
  }

// I. PREPARE FIXED-FORMAT INPUT FOR COBOL

// Send all 30 products in catalog order: ID, three quantities, base price in centavos, then stock.
// Quantities and stock use 6 digits; the base price uses 8 digits, with fields separated by pipes.
  const input = products.map((product) => {
    const selected = quantities.get(product.id);
    return [
      product.id,
      String(selected.small).padStart(6, '0'),
      String(selected.medium).padStart(6, '0'),
      String(selected.large).padStart(6, '0'),
      String(product.basePriceCents).padStart(8, '0'),
      String(product.stock).padStart(6, '0'),
    ].join('|');
  }).join('\n') + '\n';

  let output;
  try {
    output = await runCobol([], input);
  } catch (error) {
    return {
      status: 503,
      body: { error: 'The COBOL checkout program could not run.', detail: error.message, fix: COBOL_FIX },
    };
  }

// J. HANDLE COBOL ERRORS AND VALIDATE OUTPUT

// COBOL reports rejected input and insufficient stock using a separate ERROR response format.
  const errorResult = /^ERROR\|(INVALID_INPUT|INSUFFICIENT_STOCK)\|([A-Z0-9-]+)$/.exec(output);
  if (errorResult) {
    const [, code, productId] = errorResult;
    return {
      status: code === 'INSUFFICIENT_STOCK' ? 409 : 400,
      body: {
        error: code === 'INSUFFICIENT_STOCK'
          ? 'One or more poster quantities exceed available stock.'
          : 'COBOL rejected the checkout input.',
        code,
        productId,
      },
    };
  }

  // A success response contains the 15-digit total followed by 30 six-digit stock values.
  const result = output.split('|');
  if (result.length !== 32 || result[0] !== 'OK'
      || !/^\d{15}$/.test(result[1])
      || result.slice(2).some((stock) => !/^\d{6}$/.test(stock))) {
    return {
      status: 502,
      body: { error: 'COBOL returned an unexpected checkout result.', detail: output, fix: COBOL_FIX },
    };
  }

  const totalCents = Number(result[1]);
  const newStocks = result.slice(2).map(Number);
  // Reject inconsistent output before changing the in-memory catalog.
  if (!Number.isSafeInteger(totalCents)
      || products.some((product, index) => {
        const selected = quantities.get(product.id);
        const totalQuantity = selected.small + selected.medium + selected.large;
        return newStocks[index] !== product.stock - totalQuantity;
      })) {
    return { status: 502, body: { error: 'COBOL returned inconsistent checkout values.' } };
  }

// K. UPDATE INVENTORY AND PREPARE RECEIPT ITEMS

  products = products.map((product, index) => ({ ...product, stock: newStocks[index] }));
  const receiptItems = selectedItems.map(({ product, sizeId, quantity }) => {
    const factor = sizePriceFactors[sizeId];
    const unitPriceCents = product.basePriceCents * factor.numerator / factor.denominator;
    return {
      id: product.id,
      name: product.name,
      variant: product.variant,
      size: sizeNames[sizeId],
      quantity,
      unitPriceCents,
      subtotalCents: unitPriceCents * quantity,
    };
  });

  return {
    status: 200,
    body: { items: receiptItems, products, totalCents },
  };
}

// L. API ROUTES

async function handleApi(request, response, pathname) {
  // The API is ready only when the compiled COBOL program returns its expected health response.
  if (request.method === 'GET' && pathname === '/api/status') {
    try {
      const output = await runCobol(['--health']);
      if (output === 'COBOL_READY') {
        sendJson(response, 200, { api: 'connected', cobolConnected: true });
        return;
      }
      sendJson(response, 503, { api: 'connected', cobolConnected: false, error: 'COBOL health check returned an unexpected response.', fix: COBOL_FIX });
    } catch (error) {
      sendJson(response, 503, { api: 'connected', cobolConnected: false, error: 'GnuCOBOL is not connected to the API.', detail: error.message, fix: COBOL_FIX });
    }
    return;
  }

  if (request.method === 'GET' && pathname === '/api/products') {
    sendJson(response, 200, { products });
    return;
  }

  if (request.method === 'POST' && pathname === '/api/checkout') {
    try {
      const result = await checkout(await readJson(request));
      sendJson(response, result.status, result.body);
    } catch (error) {
      sendJson(response, error.status || 500, { error: error.message });
    }
    return;
  }

  if (request.method === 'POST' && pathname === '/api/reset') {
    const resetProducts = await resetInventory();
    sendJson(response, 200, { products: resetProducts });
    return;
  }

  sendJson(response, 404, { error: 'API route not found.' });
}

// M. HTTP SERVER AND STATIC FILE SERVING

const server = http.createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname.startsWith('/api/')) {
    await handleApi(request, response, pathname);
    return;
  }

  // Serve index.html at the site root; other non-API paths map to requested static files.
  const requestedPath = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.resolve(__dirname, `.${requestedPath}`);
  if (!filePath.startsWith(`${__dirname}${path.sep}`)) {
    response.writeHead(404);
    response.end('Not found');
    return;
  }
  fs.readFile(filePath, (error, contents) => {
    if (error) {
      response.writeHead(404);
      response.end('Not found');
      return;
    }
    response.writeHead(200, { 'content-type': contentTypes[path.extname(filePath)] || 'application/octet-stream' });
    response.end(contents);
  });
});

// N. START THE SERVER

server.listen(PORT, '0.0.0.0', () => {
  console.log(`IVY Posters listening on http://0.0.0.0:${PORT}`);
});