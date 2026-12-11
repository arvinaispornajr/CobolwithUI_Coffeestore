// A. INITIAL DATA AND PROGRAM SETTINGS

// [Defines the order in which the ten movie groups appear on the page.]
const movieOrder = ['ODY', 'PHM', 'BND', 'WER', 'DMS', 'DTH', 'OBS', 'TFV', 'RSD', 'BCK'];
// [Defines the print sizes and the fraction used to calculate each size price.]
const sizes = [
  { id: 'small', label: 'Small', numerator: 1, denominator: 1 },
  { id: 'medium', label: 'Medium', numerator: 3, denominator: 2 },
  { id: 'large', label: 'Large', numerator: 2, denominator: 1 },
];
const sizeDimensions = {
  small: '12 × 18 in',
  medium: '18 × 27 in',
  large: '24 × 36 in',
};

// [Stores the complete poster catalog received from the server.]
let products = [];
// [Stores the same catalog grouped into ten movies with three variants each.]
let movies = [];
// [Stores selected poster and size combinations as entries in the shopper's basket.]
const basket = new Map();
const orderHistory = [];
let nextOrderNumber = 1;
// [Stores the movie currently shown in the product detail view.]
let activeMovieCode = '';
// [Stores the currently selected poster variant ID.]
let selectedVariantId = '';
// [Stores the currently selected print size.]
let selectedSize = 'small';
// [Stores the number of prints selected before adding them to the basket.]
let selectedQuantity = 1;
// [Prevents inventory reset actions from overlapping.]
let resetBusy = false;
// [Prevents checkout actions from overlapping.]
let checkoutBusy = false;
// [Stores the server-confirmed receipt after a successful checkout.]
let lastReceipt = null;

// B. HTML ELEMENT REFERENCES

// [Gets page elements once so JavaScript can update their content and behavior.]
const catalogStatus = document.querySelector('#catalog-status');
const movieGrid = document.querySelector('#movie-grid');
const collectionView = document.querySelector('#collection-view');
const productView = document.querySelector('#product-view');
const productDetail = document.querySelector('#product-detail');
const basketItems = document.querySelector('#basket-items');
const basketTotal = document.querySelector('#basket-total');
const basketTotalLabel = document.querySelector('.basket-total span');
const estimateNote = document.querySelector('.estimate-note');
const estimateDisclaimer = estimateNote.textContent;
const checkoutButton = document.querySelector('#checkout-button');
const resetStockButton = document.querySelector('#reset-stock');
const resetStatus = document.querySelector('#reset-status');
const ordersMenu = document.querySelector('#orders-menu');
const ordersToggle = document.querySelector('#orders-toggle');
const ordersPanel = document.querySelector('#orders-panel');

// C. MONEY AND PRICE CALCULATIONS

// [Formats a centavo value as Philippine pesos for display to the user.]
function formatMoney(cents) {
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    minimumFractionDigits: 2,
  }).format(cents / 100);
}

// [Calculates the unit price for one product at the selected print size.]
function unitPriceCents(product, sizeId) {
  // [Finds the selected size information before applying its price fraction.]
  const size = sizes.find((option) => option.id === sizeId);
  if (!size) throw new Error(`Unknown print size: ${sizeId}.`);
  const price = (product.basePriceCents * size.numerator) / size.denominator;
  if (!Number.isSafeInteger(price)) throw new Error('The selected price cannot be represented in centavos.');
  return price;
}

// D. CATALOG VALIDATION AND GROUPING

// [Checks the server catalog and converts thirty poster records into ten movie groups.]
function buildMovieGroups(catalogProducts) {
  // [Rejects the catalog if it does not contain exactly thirty poster variants.]
  if (!Array.isArray(catalogProducts) || catalogProducts.length !== 30) {
    throw new Error('The poster catalog should contain 30 variants. Check the API catalog and try again.');
  }

  // [Uses a Map to collect variants that belong to the same three-letter movie code.]
  const groups = new Map();
  // [Uses a Set to detect duplicate product IDs in the catalog.]
  const seenIds = new Set();
  for (const product of catalogProducts) {
    // [Validates the product ID format and required catalog fields.]
    const match = /^([A-Z]{3})-([1-3])$/.exec(product.id);
    if (!match || !product.name || !product.variant || !product.tier
        || !Number.isSafeInteger(product.basePriceCents) || !Number.isSafeInteger(product.stock)
        || typeof product.image !== 'string') {
      throw new Error(`The product catalog has an invalid poster item${product.id ? ` (${product.id})` : ''}.`);
    }
    // [Stops grouping if the same poster ID appears more than once.]
    if (seenIds.has(product.id)) throw new Error(`The product catalog repeats ${product.id}.`);
    seenIds.add(product.id);

    // [Separates the movie code and variant number from a valid product ID.]
    const [, code, number] = match;
    if (!groups.has(code)) groups.set(code, { code, name: product.name, tier: product.tier, variants: [] });
    const group = groups.get(code);
    if (group.name !== product.name || group.tier !== product.tier) {
      throw new Error(`Poster variants for ${code} have inconsistent movie details.`);
    }
    group.variants.push({ ...product, variantNumber: Number(number) });
  }

  // [Checks that the catalog has ten movies and exactly three variants for each movie.]
  if (groups.size !== 10 || [...groups.values()].some((movie) => movie.variants.length !== 3)) {
    throw new Error('Each of the 10 movies must have exactly three poster variants.');
  }

  // [Sorts the variants and movies before returning a display-ready catalog.]
  return [...groups.values()]
    .map((movie) => ({ ...movie, variants: movie.variants.sort((a, b) => a.variantNumber - b.variantNumber) }))
    .sort((a, b) => movieOrder.indexOf(a.code) - movieOrder.indexOf(b.code));
}

// E. SHARED STATUS AND LOOKUP FUNCTIONS

// [Updates the catalog status message and applies an error style when needed.]
function setCatalogStatus(message, isError = false) {
  catalogStatus.textContent = message;
  catalogStatus.classList.toggle('is-error', isError);
}

// [Finds a movie group using its three-letter code.]
function getMovie(code) {
  return movies.find((movie) => movie.code === code);
}

// [Finds one poster product using its complete product ID.]
function getProduct(id) {
  return products.find((product) => product.id === id);
}

// [Adds the basket quantities for every size of one poster variant.]
function quantityInBasketForVariant(productId) {
  let quantity = 0;
  for (const item of basket.values()) {
    if (item.productId === productId) quantity += item.quantity;
  }
  return quantity;
}

// F. MOVIE COLLECTION VIEW

// [Creates the movie card grid for the current catalog.]
function renderMovieGrid() {
  // [Creates one accessible button for every movie in the collection.]
  movieGrid.replaceChildren(...movies.map((movie) => {
    const poster = movie.variants[0];
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'movie-card';
    card.setAttribute('aria-label', `View ${movie.name} poster variants`);
    // [Opens the selected movie's detail view when the card is clicked.]
    card.addEventListener('click', () => openMovie(movie.code));

    const imageWrap = document.createElement('span');
    imageWrap.className = 'poster-wrap';
    const image = document.createElement('img');
    image.className = 'movie-poster';
    image.src = poster.image;
    image.alt = `${movie.name} — ${poster.variant}`;
    image.loading = 'lazy';

    const variantImages = movie.variants.slice(1).map((variant, index) => {
      const variantImage = document.createElement('img');
      variantImage.className = `movie-poster-variant movie-poster-variant-${index === 0 ? 'first' : 'second'}`;
      variantImage.src = variant.image;
      variantImage.alt = '';
      variantImage.loading = 'lazy';
      variantImage.setAttribute('aria-hidden', 'true');
      return variantImage;
    });

    const overlay = document.createElement('span');
    overlay.className = 'poster-overlay';
    const overlayText = document.createElement('span');
    overlayText.textContent = 'View posters';
    const arrow = document.createElement('span');
    arrow.className = 'poster-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '↗';
    overlay.append(overlayText, arrow);
    imageWrap.append(...variantImages, image, overlay);

    const copy = document.createElement('span');
    copy.className = 'movie-card-copy';
    const text = document.createElement('span');
    const title = document.createElement('span');
    title.className = 'movie-card-title';
    title.textContent = movie.name;
    const meta = document.createElement('span');
    meta.className = 'movie-card-meta';
    meta.textContent = '3 variants';
    text.append(title, meta);
    const price = document.createElement('span');
    price.className = 'movie-card-price';
    price.textContent = formatMoney(poster.basePriceCents);
    copy.append(text, price);
    card.append(imageWrap, copy);
    return card;
  }));
}

// [Switches from the collection view to the detail view for one movie.]
function openMovie(code) {
  const movie = getMovie(code);
  if (!movie) return;
  activeMovieCode = code;
  selectedVariantId = movie.variants[0].id;
  selectedSize = 'small';
  selectedQuantity = 1;
  collectionView.hidden = true;
  productView.hidden = false;
  renderProductDetail();
  productView.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// [Closes the product detail view and returns the user to the movie collection.]
function returnToCollection() {
  activeMovieCode = '';
  productView.hidden = true;
  collectionView.hidden = false;
  document.querySelector('#collection').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// G. POSTER PRODUCT DETAIL VIEW

// [Builds the selected movie, artwork choices, size choices, and purchase controls.]
function renderProductDetail() {
  const movie = getMovie(activeMovieCode);
  const product = getProduct(selectedVariantId);
  if (!movie || !product) {
    returnToCollection();
    return;
  }
  // [Calculates how many copies remain after subtracting this variant's basket quantity.]
  const inBasket = quantityInBasketForVariant(product.id);
  const remaining = Math.max(0, product.stock - inBasket);
  selectedQuantity = Math.min(Math.max(1, selectedQuantity), Math.max(1, remaining));

  const art = document.createElement('div');
  art.className = 'detail-art';
  const poster = document.createElement('img');
  poster.className = 'detail-poster';
  poster.src = product.image;
  poster.alt = `${movie.name}, ${product.variant}`;
  art.append(poster);

  const copy = document.createElement('div');
  copy.className = 'detail-copy';
  const title = document.createElement('h2');
  title.className = 'detail-title';
  title.id = 'product-title';
  title.textContent = movie.name;
  const subtitle = document.createElement('p');
  subtitle.className = 'detail-subtitle';
  subtitle.textContent = 'Choose your artwork and preferred print size.';
  copy.append(title, subtitle);

  const variantLabel = document.createElement('div');
  variantLabel.className = 'option-label';
  const variantPrompt = document.createElement('span');
  variantPrompt.textContent = 'Poster variant';
  const selectedVariantName = document.createElement('strong');
  selectedVariantName.textContent = product.variant;
  variantLabel.append(variantPrompt, selectedVariantName);
  const variantOptions = document.createElement('div');
  variantOptions.className = 'variant-options';
  // [Creates a selectable variant button for each poster artwork.]
  for (const variant of movie.variants) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'variant-option';
    button.disabled = checkoutBusy;
    button.setAttribute('aria-pressed', String(variant.id === product.id));
    // [Updates the selected variant and redraws the detail view after a click.]
    button.addEventListener('click', () => {
      if (checkoutBusy) return;
      selectedVariantId = variant.id;
      selectedQuantity = 1;
      renderProductDetail();
    });
    const thumbnail = document.createElement('img');
    thumbnail.src = variant.image;
    thumbnail.alt = '';
    thumbnail.loading = 'lazy';
    const label = document.createElement('span');
    label.textContent = variant.variant;
    button.append(thumbnail, label);
    variantOptions.append(button);
  }
  copy.append(variantLabel, variantOptions);

  const sizeLabel = document.createElement('div');
  sizeLabel.className = 'option-label';
  const sizePrompt = document.createElement('span');
  sizePrompt.textContent = 'Print size';
  sizeLabel.append(sizePrompt);
  const sizeOptions = document.createElement('div');
  sizeOptions.className = 'size-options';
  // [Creates a print-size button and shows the calculated price for that size.]
  for (const size of sizes) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'size-option';
    button.disabled = checkoutBusy;
    button.setAttribute('aria-pressed', String(size.id === selectedSize));
    // [Updates the selected size and recalculates the purchase display after a click.]
    button.addEventListener('click', () => {
      if (checkoutBusy) return;
      selectedSize = size.id;
      renderProductDetail();
    });
    const sizeName = document.createElement('span');
    sizeName.textContent = size.label;
    const dimensions = document.createElement('span');
    dimensions.className = 'size-dimensions';
    dimensions.textContent = sizeDimensions[size.id];
    const price = document.createElement('strong');
    price.textContent = formatMoney(unitPriceCents(product, size.id));
    button.append(sizeName, dimensions, price);
    sizeOptions.append(button);
  }
  copy.append(sizeLabel, sizeOptions);

  const availability = document.createElement('p');
  availability.className = `detail-availability${remaining > 0 && remaining < 5 ? ' is-low' : ''}`;
  availability.textContent = remaining > 0 ? `${remaining} available` : 'Currently out of stock';
  copy.append(availability);

  const purchase = document.createElement('div');
  purchase.className = 'detail-purchase';
  const quantity = document.createElement('div');
  quantity.className = 'detail-quantity';
  const decrease = document.createElement('button');
  decrease.type = 'button';
  decrease.setAttribute('aria-label', 'Decrease quantity');
  decrease.textContent = '−';
  decrease.disabled = checkoutBusy || selectedQuantity <= 1 || remaining === 0;
  // [Reduces the selected quantity while preventing it from falling below one.]
  decrease.addEventListener('click', () => {
    if (checkoutBusy) return;
    selectedQuantity = Math.max(1, selectedQuantity - 1);
    renderProductDetail();
  });
  const quantityValue = document.createElement('output');
  quantityValue.textContent = String(selectedQuantity);
  const increase = document.createElement('button');
  increase.type = 'button';
  increase.setAttribute('aria-label', 'Increase quantity');
  increase.textContent = '+';
  increase.disabled = checkoutBusy || remaining === 0 || selectedQuantity >= remaining;
  // [Increases the selected quantity without exceeding available stock.]
  increase.addEventListener('click', () => {
    if (checkoutBusy) return;
    selectedQuantity = Math.min(remaining, selectedQuantity + 1);
    renderProductDetail();
  });
  quantity.append(decrease, quantityValue, increase);

  const addButton = document.createElement('button');
  addButton.type = 'button';
  addButton.className = 'add-to-cart';
  addButton.textContent = `Add · ${formatMoney(unitPriceCents(product, selectedSize) * selectedQuantity)}`;
  addButton.disabled = checkoutBusy || remaining === 0;
  // [Adds the selected poster, size, and quantity to the basket when clicked.]
  addButton.addEventListener('click', () => addToBasket(product, selectedSize, selectedQuantity));
  purchase.append(quantity, addButton);
  copy.append(purchase);

  const addedMessage = document.createElement('p');
  addedMessage.className = 'added-message';
  addedMessage.id = 'added-message';
  copy.append(addedMessage);
  productDetail.replaceChildren(art, copy);
}

// H. BASKET MUTATION AND RECEIPT RENDERING

// [Checks stock, combines matching basket entries, and redraws basket information.]
function addToBasket(product, sizeId, quantity) {
  if (checkoutBusy) return;
  const remaining = product.stock - quantityInBasketForVariant(product.id);
  if (quantity < 1 || quantity > remaining) return;
  // [Creates a unique key so each poster and print-size combination stays separate.]
  const key = `${product.id}|${sizeId}`;
  const existing = basket.get(key);
  basket.set(key, { productId: product.id, sizeId, quantity: (existing?.quantity || 0) + quantity });
  lastReceipt = null;
  resetStatus.textContent = '';
  selectedQuantity = 1;
  renderBasket();
  renderProductDetail();
  const message = document.querySelector('#added-message');
  if (message) message.textContent = `${quantity} ${sizes.find((size) => size.id === sizeId).label} print${quantity === 1 ? '' : 's'} added to your shortlist.`;
}

// [Changes or removes one basket line while respecting the remaining stock limit.]
function updateBasketQuantity(key, change) {
  if (checkoutBusy) return;
  const entry = basket.get(key);
  if (!entry) return;
  const product = getProduct(entry.productId);
  const next = entry.quantity + change;
  if (next <= 0) basket.delete(key);
  else if (quantityInBasketForVariant(product.id) + change <= product.stock) {
    basket.set(key, { ...entry, quantity: next });
  }
  lastReceipt = null;
  resetStatus.textContent = '';
  renderBasket();
  if (activeMovieCode) renderProductDetail();
}

// [Creates the confirmed order receipt shown after a successful checkout.]
function renderReceipt() {
  const heading = document.createElement('p');
  heading.className = 'eyebrow';
  heading.textContent = 'ORDER CONFIRMED';
  const note = document.createElement('p');
  note.className = 'empty-state';
  note.textContent = 'Your poster order is confirmed. No real payment was processed.';
  const rows = lastReceipt.items.map((item) => {
    const row = document.createElement('div');
    row.className = 'basket-line';
    const copy = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'basket-line-name';
    name.textContent = item.name;
    const detail = document.createElement('span');
    detail.className = 'basket-line-detail';
    detail.textContent = `${item.variant} · ${item.size} · Quantity ${item.quantity}`;
    const unitPrice = document.createElement('span');
    unitPrice.className = 'basket-unit-price';
    unitPrice.textContent = `${formatMoney(item.unitPriceCents)} each`;
    const subtotal = document.createElement('strong');
    subtotal.className = 'basket-line-sub';
    subtotal.textContent = `Subtotal ${formatMoney(item.subtotalCents)}`;
    copy.append(name, detail, unitPrice, subtotal);
    row.append(copy);
    return row;
  });
  basketItems.replaceChildren(heading, note, ...rows);
}

function renderOrderHistory() {
  const heading = document.createElement('p');
  heading.className = 'orders-panel-heading';
  heading.textContent = 'Completed orders';

  const entries = orderHistory.map((order) => {
    const entry = document.createElement('article');
    entry.className = 'order-history-entry';

    const number = document.createElement('h3');
    number.className = 'order-history-number';
    number.textContent = order.orderNumber;

    const items = document.createElement('ul');
    items.className = 'order-history-items';
    for (const item of order.items) {
      const line = document.createElement('li');
      const product = getProduct(item.id);
      const poster = document.createElement('img');
      poster.className = 'order-history-poster';
      poster.src = product.image;
      poster.alt = `${item.name}, ${item.variant}`;
      poster.loading = 'lazy';
      const name = document.createElement('span');
      name.className = 'order-history-item-name';
      name.textContent = item.name;
      const details = document.createElement('span');
      details.className = 'order-history-item-details';
      details.textContent = `${item.variant} · ${item.size} · Quantity ${item.quantity}`;
      const copy = document.createElement('div');
      copy.className = 'order-history-item-copy';
      copy.append(name, details);
      line.append(poster, copy);
      items.append(line);
    }

    const total = document.createElement('p');
    total.className = 'order-history-total';
    const totalLabel = document.createElement('span');
    totalLabel.textContent = 'Confirmed total';
    const totalValue = document.createElement('strong');
    totalValue.textContent = formatMoney(order.totalCents);
    total.append(totalLabel, totalValue);

    entry.append(number, items, total);
    return entry;
  });

  if (entries.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'orders-empty';
    empty.textContent = 'No completed orders yet.';
    entries.push(empty);
  }
  ordersPanel.replaceChildren(heading, ...entries);
}

// [Rebuilds the basket sidebar with quantities, line totals, and estimated total.]
function renderBasket() {
  // [Reads every basket entry and adds all quantities for the basket count.]
  const entries = [...basket.entries()];
  const totalQuantity = entries.reduce((sum, [, entry]) => sum + entry.quantity, 0);
  document.querySelector('#basket-count-side').textContent = String(totalQuantity);

  let totalCents = 0;
  if (entries.length === 0 && lastReceipt) {
    renderReceipt();
    totalCents = lastReceipt.totalCents;
  } else if (entries.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = 'Your shortlist is waiting for its first poster.';
    basketItems.replaceChildren(empty);
  } else {
    const rows = entries.map(([key, entry]) => {
      const product = getProduct(entry.productId);
      const size = sizes.find((option) => option.id === entry.sizeId);
      const unitPrice = unitPriceCents(product, entry.sizeId);
      const lineTotal = unitPrice * entry.quantity;
      totalCents += lineTotal;

      const row = document.createElement('div');
      row.className = 'basket-line';
      const copy = document.createElement('div');
      const name = document.createElement('div');
      name.className = 'basket-line-name';
      name.textContent = product.name;
      const detail = document.createElement('span');
      detail.className = 'basket-line-detail';
      detail.textContent = `${product.variant} · ${size.label}`;
      const price = document.createElement('span');
      price.className = 'basket-unit-price';
      price.textContent = `${formatMoney(unitPrice)} each`;
      const subtotal = document.createElement('strong');
      subtotal.className = 'basket-line-sub';
      subtotal.textContent = formatMoney(lineTotal);
      copy.append(name, detail, price, subtotal);

      const controls = document.createElement('div');
      controls.className = 'quantity-controls';
      const decrement = document.createElement('button');
      decrement.type = 'button';
      decrement.textContent = '−';
      decrement.setAttribute('aria-label', `Remove one ${size.label} ${product.name} poster`);
      // [Registers basket controls so users can reduce or increase a quantity.]
      decrement.addEventListener('click', () => updateBasketQuantity(key, -1));
      const count = document.createElement('span');
      count.textContent = String(entry.quantity);
      const increment = document.createElement('button');
      increment.type = 'button';
      increment.textContent = '+';
      increment.setAttribute('aria-label', `Add one ${size.label} ${product.name} poster`);
      increment.disabled = checkoutBusy || quantityInBasketForVariant(product.id) >= product.stock;
      increment.addEventListener('click', () => updateBasketQuantity(key, 1));
      decrement.disabled = checkoutBusy;
      controls.append(decrement, count, increment);
      row.append(copy, controls);
      return row;
    });
    basketItems.replaceChildren(...rows);
  }
  basketTotal.textContent = formatMoney(totalCents);
  basketTotalLabel.textContent = lastReceipt && entries.length === 0 ? 'Confirmed order total' : 'Estimated total';
  estimateNote.textContent = lastReceipt && entries.length === 0
    ? 'Your total and stock availability have been confirmed. No real payment was processed.'
    : estimateDisclaimer;
  checkoutButton.disabled = checkoutBusy || resetBusy || entries.length === 0 || products.length === 0;
  checkoutButton.textContent = checkoutBusy
    ? 'Processing order…'
    : lastReceipt && entries.length === 0 ? 'Order confirmed' : 'Confirm poster order';
  resetStockButton.disabled = products.length === 0 || resetBusy || checkoutBusy;
}

// [Redraws the collection, basket, and active product detail after shared state changes.]
function renderAll() {
  renderMovieGrid();
  renderBasket();
  if (activeMovieCode) renderProductDetail();
}

// I. SERVER API: LOAD CATALOG

// [Requests the poster catalog from the Node.js server and prepares it for display.]
async function loadCatalog() {
  // [Requires HTTP serving because browser file access cannot use the app API.]
  if (window.location.protocol === 'file:') {
    setCatalogStatus('Open the app through the Node server with npm start to load the poster catalog.', true);
    return;
  }

  try {
    // [Sends an HTTP GET request to receive the current poster products.]
    const response = await fetch('/api/products');
    if (!response.ok) throw new Error(`Catalog request failed with HTTP ${response.status}.`);
    const result = await response.json();
    if (!result || !Array.isArray(result.products)) throw new Error('The products API returned an invalid catalog.');
    products = result.products;
    movies = buildMovieGroups(products);
    renderAll();
    setCatalogStatus('');
  } catch (error) {
    setCatalogStatus(`${error.message} Start the server with npm start and reload this page.`, true);
  }
}

// J. SERVER API: RESET INVENTORY

// [Requests the server to restore stock and then updates the local catalog.]
async function resetInventory() {
  if (resetBusy || products.length === 0) return;
  resetBusy = true;
  resetStatus.textContent = 'Resetting inventory…';
  renderBasket();
  try {
    // [Sends an HTTP POST request that asks the server to reset inventory.]
    const response = await fetch('/api/reset', { method: 'POST' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Inventory reset failed with HTTP ${response.status}.`);
    if (!Array.isArray(result.products) || result.products.length !== products.length) {
      throw new Error('The reset response did not contain the expected poster catalog.');
    }
    products = result.products;
    movies = buildMovieGroups(products);
    resetStatus.textContent = 'Inventory restored. Your shortlist is unchanged.';
    renderAll();
  } catch (error) {
    resetStatus.textContent = error.message;
  } finally {
    resetBusy = false;
    renderBasket();
  }
}

// K. CHECKOUT RESPONSE VALIDATION

// [Validates the receipt and refreshed catalog returned by the checkout API.]
function validateCheckoutResponse(result) {
  // [Rejects a response that lacks the required receipt, total, or product array.]
  if (!result || !Array.isArray(result.items) || result.items.length === 0
      || !Number.isSafeInteger(result.totalCents) || result.totalCents < 0
      || !Array.isArray(result.products)) {
    throw new Error('The checkout API returned an incomplete confirmation.');
  }
  // [Rebuilds movie groups only after confirming that the product array is valid.]
  const refreshedMovies = buildMovieGroups(result.products);
  // [Creates a set of accepted receipt size names for field validation.]
  const validSizes = new Set(sizes.map((size) => size.label));
  for (const item of result.items) {
    if (!item || typeof item.id !== 'string' || typeof item.name !== 'string'
        || typeof item.variant !== 'string' || !validSizes.has(item.size)
        || !Number.isSafeInteger(item.quantity) || item.quantity <= 0
        || !Number.isSafeInteger(item.unitPriceCents) || item.unitPriceCents < 0
        || !Number.isSafeInteger(item.subtotalCents)
        || item.subtotalCents !== item.unitPriceCents * item.quantity) {
      throw new Error('The checkout API returned an invalid receipt item.');
    }
  }
  return refreshedMovies;
}

// L. SERVER API: CONFIRM CHECKOUT

// [Sends basket items to COBOL through Node.js and shows the confirmed result.]
async function checkout() {
  if (checkoutBusy || resetBusy || basket.size === 0) return;
  checkoutBusy = true;
  resetStatus.textContent = '';
  renderBasket();

  try {
    // [Sends the basket as JSON to the checkout API using an HTTP POST request.]
    const response = await fetch('/api/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: [...basket.values()] }),
    });
    // [Reads the server's JSON result inside a separate error-handling block.]
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error(`Checkout failed with HTTP ${response.status}; the server returned an unreadable response.`);
    }
    if (!response.ok) {
      const product = result?.productId ? ` (${result.productId})` : '';
      throw new Error(`${result?.error || `Checkout failed with HTTP ${response.status}.`}${product}`);
    }

    // [Accepts the checkout result only after all receipt fields are validated.]
    const refreshedMovies = validateCheckoutResponse(result);
    products = result.products;
    movies = refreshedMovies;
    orderHistory.unshift({
      orderNumber: `IVY-${String(nextOrderNumber).padStart(4, '0')}`,
      items: result.items,
      totalCents: result.totalCents,
    });
    nextOrderNumber += 1;
    renderOrderHistory();
    lastReceipt = { items: result.items, totalCents: result.totalCents };
    basket.clear();
    renderAll();
    resetStatus.textContent = 'Order confirmed. No real payment was processed.';

    // [Performs a second catalog request to confirm the latest stock values.]
    try {
      const productsResponse = await fetch('/api/products');
      if (!productsResponse.ok) {
        throw new Error(`Product refresh failed with HTTP ${productsResponse.status}.`);
      }
      const catalog = await productsResponse.json();
      if (!catalog || !Array.isArray(catalog.products)) {
        throw new Error('The products API returned an invalid catalog.');
      }
      const refreshedCatalogMovies = buildMovieGroups(catalog.products);
      products = catalog.products;
      movies = refreshedCatalogMovies;
      renderAll();
    } catch (error) {
      resetStatus.textContent = `Order confirmed. Stock refresh failed: ${error.message} Reload the page to refresh inventory. No real payment was processed.`;
    }
  } catch (error) {
    resetStatus.textContent = `Order not confirmed. ${error.message} Your shortlist is unchanged.`;
  } finally {
    checkoutBusy = false;
    renderAll();
  }
}

// M. PAGE STARTUP AND EVENT LISTENERS

// [Connects navigation and control buttons to their corresponding JavaScript actions.]
function setOrdersPanelOpen(isOpen) {
  ordersPanel.hidden = !isOpen;
  ordersToggle.setAttribute('aria-expanded', String(isOpen));
}

document.querySelector('#back-to-collection').addEventListener('click', returnToCollection);
ordersToggle.addEventListener('click', () => {
  setOrdersPanelOpen(ordersPanel.hidden);
});
document.addEventListener('click', (event) => {
  if (!ordersMenu.contains(event.target)) setOrdersPanelOpen(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !ordersPanel.hidden) {
    setOrdersPanelOpen(false);
    ordersToggle.focus();
  }
});
resetStockButton.addEventListener('click', resetInventory);
checkoutButton.addEventListener('click', checkout);

// [Starts the application by loading the catalog as soon as the script runs.]
renderOrderHistory();
loadCatalog();
