// A. REQUIRED MODULES AND SERVER SETTINGS

// [Imports Node.js tools for starting processes, reading files, creating HTTP servers, and handling paths.]
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

// [Defines the network port and the location of the compiled COBOL executable.]
const PORT = Number(process.env.PORT) || 4173;
const COBOL_PROGRAM = path.join(__dirname, 'backend', 'shop');
const COBOL_FIX = 'Run npm run build:cobol. If cobc is missing, rebuild the Codespace container or install GnuCOBOL.';
// [Defines MIME types so the browser receives static CSS, HTML, JavaScript, and image files correctly.]
const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
};

// B. MOVIE CATALOG AND PRODUCT GENERATION

// [Stores the ten movies, their tiers, and their starting base prices.]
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
// [Defines the three artwork labels reused for every movie.]
const variantNames = ['Variant A', 'Variant B', 'Variant C'];
// [Generates thirty product records by combining each movie with three variants.]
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

// [Creates a working copy of the catalog so stock changes do not alter the original starting values.]
let products = startingProducts.map((product) => ({ ...product }));
// [Stores a promise chain that makes checkout and reset operations run one at a time.]
let checkoutQueue = Promise.resolve();

// D. SEND JSON RESPONSES

// [Sets the HTTP status and content type, then converts a JavaScript object to JSON text.]
function sendJson(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

// E. RUN THE COBOL EXECUTABLE

// [Starts COBOL as a child process and uses a promise to return output or report an error.]
function runCobol(args = [], input = '') {
  return new Promise((resolve, reject) => {
    // [1. Starts the COBOL executable with optional arguments and separate text pipes.]
    const process = spawn(COBOL_PROGRAM, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    // [Stores normal output and error output as text is received.]
    let stdout = '';
    let stderr = '';

    process.stdout.setEncoding('utf8');
    process.stderr.setEncoding('utf8');
    // [2. Collects stdout and stderr in chunks because child-process output may arrive in parts.]
    process.stdout.on('data', (chunk) => { stdout += chunk; });
    process.stderr.on('data', (chunk) => { stderr += chunk; });
    process.on('error', reject);
    // [3. Resolves successful output or rejects with the COBOL error message.]
    process.on('close', (code) => {
      if (code === 0) {
        resolve(stdout.trim());
        return;
      }
      const error = new Error(stderr.trim() || `COBOL process exited with code ${code}.`);
      error.stdout = stdout.trim();
      reject(error);
    });
    // [4. Sends the fixed-format text to COBOL through standard input and closes the pipe.]
    process.stdin.end(input);
  });
}

// F. READ AND VALIDATE INCOMING JSON

// [Reads the browser request body, limits it, and converts valid JSON text into a JavaScript object.]
async function readJson(request) {
  // [5. Reads request chunks and stops the operation if the body becomes too large.]
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 16_384) {
      throw Object.assign(new Error('Request body is too large.'), { status: 413 });
    }
  }
  // [6. Parses JSON and returns a status-coded error if the text is not valid JSON.]
  try {
    return JSON.parse(body);
  } catch {
    throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 });
  }
}

// G. CHECKOUT QUEUE AND INVENTORY RESET

// [Queues a checkout after earlier operations and prevents a failed operation from stopping later work.]
function checkout(body) {
  const operation = checkoutQueue.then(() => performCheckout(body));
  checkoutQueue = operation.catch(() => {});
  return operation;
}

// [Queues inventory reset after any earlier checkout and restores every product to its original copy.]
function resetInventory() {
  const operation = checkoutQueue.then(() => {
    products = startingProducts.map((product) => ({ ...product }));
    return products;
  });
  checkoutQueue = operation.catch(() => {});
  return operation;
}

// H. CHECKOUT INPUT VALIDATION

// [Performs checkout in one ordered step and returns an HTTP-style status with a response body.]
async function performCheckout(body) {
  // [Rejects missing bodies and orders that do not contain at least one item.]
  if (!body || !Array.isArray(body.items) || body.items.length === 0) {
    return { status: 400, body: { error: 'Send an items array to place an order.' } };
  }

  // [Maps each size ID to its display name and price-calculation fraction.]
  const sizeNames = { small: 'Small', medium: 'Medium', large: 'Large' };
  const sizePriceFactors = {
    small: { numerator: 1, denominator: 1 },
    medium: { numerator: 3, denominator: 2 },
    large: { numerator: 2, denominator: 1 },
  };
  // [Creates a quantity table for all three sizes of each poster variant.]
  const quantities = new Map(products.map((product) => [product.id, {
    small: 0,
    medium: 0,
    large: 0,
  }]));
  // [Stores receipt details and tracks duplicate poster-and-size selections.]
  const selectedItems = [];
  const seenSelections = new Set();
  // [1. Checks each requested item for valid fields, existing products, quantity limits, and duplicates.]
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

  // [2. Validates the server catalog itself before any purchase reaches COBOL.]
  if (products.length !== 30 || products.some((product, index) =>
    product.id !== startingProducts[index]?.id
    || !Number.isSafeInteger(product.basePriceCents)
    || product.basePriceCents < 0 || product.basePriceCents > 99_999_999
    || !Number.isSafeInteger(product.stock) || product.stock < 0 || product.stock > 999_999)) {
    return { status: 500, body: { error: 'The server poster catalog is invalid or out of order.' } };
  }

// I. PREPARE FIXED-FORMAT INPUT FOR COBOL

// [3. Builds one pipe-separated record for every product using fixed-width numeric fields.]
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

  // [4. Sends all thirty records to COBOL through standard input.]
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

// [5. Checks whether COBOL returned a structured validation or insufficient-stock error.]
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

  // [6. Separates a successful COBOL response and validates its exact field count and formats.]
  const result = output.split('|');
  if (result.length !== 32 || result[0] !== 'OK'
      || !/^\d{15}$/.test(result[1])
      || result.slice(2).some((stock) => !/^\d{6}$/.test(stock))) {
    return {
      status: 502,
      body: { error: 'COBOL returned an unexpected checkout result.', detail: output, fix: COBOL_FIX },
    };
  }

  // [7. Converts the confirmed total and thirty stock values from text to numbers.]
  const totalCents = Number(result[1]);
  const newStocks = result.slice(2).map(Number);
  // [8. Confirms the returned stock equals original stock minus the requested quantities.]
  if (!Number.isSafeInteger(totalCents)
      || products.some((product, index) => {
        const selected = quantities.get(product.id);
        const totalQuantity = selected.small + selected.medium + selected.large;
        return newStocks[index] !== product.stock - totalQuantity;
      })) {
    return { status: 502, body: { error: 'COBOL returned inconsistent checkout values.' } };
  }

// K. UPDATE INVENTORY AND PREPARE RECEIPT ITEMS

// [9. Applies COBOL-confirmed stock values and calculates every selected receipt line.]
  products = products.map((product, index) => ({ ...product, stock: newStocks[index] }));
  const receiptItems = selectedItems.map(({ product, sizeId, quantity }) => {
    // [Calculates each unit price and then multiplies it by the requested quantity.]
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

// [Dispatches status, catalog, checkout, and reset requests based on method and URL path.]
async function handleApi(request, response, pathname) {
  // [1. Runs a COBOL health check and reports whether the executable is reachable.]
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

  // [2. Returns the current in-memory product catalog and stock values.]
  if (request.method === 'GET' && pathname === '/api/products') {
    sendJson(response, 200, { products });
    return;
  }

  // [3. Reads a checkout JSON body, runs the queued operation, and sends the result.]
  if (request.method === 'POST' && pathname === '/api/checkout') {
    try {
      const result = await checkout(await readJson(request));
      sendJson(response, result.status, result.body);
    } catch (error) {
      sendJson(response, error.status || 500, { error: error.message });
    }
    return;
  }

  // [4. Resets inventory through the checkout queue and returns the starting catalog.]
  if (request.method === 'POST' && pathname === '/api/reset') {
    const resetProducts = await resetInventory();
    sendJson(response, 200, { products: resetProducts });
    return;
  }

  sendJson(response, 404, { error: 'API route not found.' });
}

// M. HTTP SERVER AND STATIC FILE SERVING

// [Creates the HTTP server and separates API requests from browser file requests.]
const server = http.createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname.startsWith('/api/')) {
    await handleApi(request, response, pathname);
    return;
  }

  // [Maps the site root to index.html or uses the requested path for another file.]
  const requestedPath = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.resolve(__dirname, `.${requestedPath}`);
  if (!filePath.startsWith(`${__dirname}${path.sep}`)) {
    response.writeHead(404);
    response.end('Not found');
    return;
  }
  // [Reads the file asynchronously and sends it with the matching content type.]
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

// [Begins listening on the configured network port and prints the local server address.]
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Corner Shop listening on http://0.0.0.0:${PORT}`);
});