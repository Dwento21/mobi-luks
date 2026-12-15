import { NO_PHOTO_URL } from '@/lib/images';
import { normalizeOrderStatus } from '@/lib/orderStatus';
import { normalizeDeliveryMethodKey } from '@/lib/commerce';

const API_BASE = import.meta.env.VITE_PAYMENT_API_URL || 'http://localhost:8787';
const CSRF_COOKIE_NAME = 'mobi_luks_csrf';
const CSRF_HEADER_NAME = 'X-CSRF-Token';

function toNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function toProductId(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.floor(num);
}

function normalizePagination(pagination, itemCount = 0, fallbackPageSize = 20) {
  const total = toNumber(pagination?.total, itemCount);
  const pageSize = Math.max(1, toNumber(pagination?.pageSize, fallbackPageSize));
  const page = Math.max(1, toNumber(pagination?.page, 1));
  const totalPages = Math.max(1, toNumber(pagination?.totalPages, Math.ceil(total / pageSize) || 1));

  return {
    total,
    page,
    pageSize,
    totalPages,
  };
}

function appendFilterValue(query, key, value) {
  if (value == null) return;

  if (Array.isArray(value)) {
    value
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .forEach((item) => query.append(key, item));
    return;
  }

  const normalized = String(value).trim();
  if (normalized) query.set(key, normalized);
}

function appendPagination(query, { page, pageSize, sort } = {}) {
  if (page != null) query.set('page', String(Math.max(1, Number(page) || 1)));
  if (pageSize != null) query.set('pageSize', String(Math.max(1, Number(pageSize) || 1)));
  if (sort) query.set('sort', String(sort));
}

function readCookie(name) {
  if (typeof document === 'undefined') return '';

  const cookie = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));

  if (!cookie) return '';
  return decodeURIComponent(cookie.slice(name.length + 1));
}

const API_TIMEOUT_MS = 30000;

// Серверні повідомлення англійською -> українською (користувач бачить їх у тостах).
const API_ERROR_TRANSLATIONS = {
  'A user with this email already exists': 'Користувач з таким email вже існує',
  'A user with this phone already exists': 'Користувач з таким телефоном вже існує',
  'Invalid phone or password': 'Невірний телефон або пароль',
  'phone and password are required': 'Вкажіть телефон і пароль',
  'firstName, lastName, email, phone and password are required': 'Заповніть імʼя, прізвище, email, телефон і пароль',
  'Email or phone is required': 'Вкажіть email або номер телефону',
  'Enter a valid email or phone number': 'Вкажіть коректний email або номер телефону',
  'Reset token is invalid or expired': 'Посилання для скидання пароля недійсне або прострочене',
  'Invalid token': 'Токен недійсний',
  'Token expired': 'Термін дії токена минув',
  'Token already used': 'Токен уже використано',
  'Token is required': 'Токен обовʼязковий',
  'Cart is empty': 'Кошик порожній',
  'items is required': 'Кошик порожній',
  'customerName and customerEmail are required': 'Вкажіть імʼя та email',
  'Valid phone is required': 'Вкажіть коректний номер телефону',
  'Valid email is required': 'Вкажіть коректний email',
  'Nova Poshta delivery requires city and warehouse selection': 'Оберіть місто та відділення Нової Пошти',
  'Pickup requires store selection': 'Оберіть магазин для самовивозу',
  'Courier delivery requires city, street and house': 'Вкажіть місто, вулицю та будинок',
  'Online payment orders are created only after successful payment confirmation': 'Замовлення з онлайн-оплатою створюється лише після успішної оплати',
  'Only online payment methods can create a payment session': 'Для цього способу оплати онлайн-сесія не потрібна',
  'Order not found': 'Замовлення не знайдено',
  'Order access denied': 'Немає доступу до цього замовлення',
  'Product not found': 'Товар не знайдено',
  'Store not found': 'Магазин не знайдено',
  'CSRF token mismatch': 'Сесія застаріла. Оновіть сторінку і спробуйте ще раз',
  Unauthorized: 'Потрібно увійти в акаунт',
};

function localizeApiError(message, status) {
  const text = String(message || '').trim();
  // уже українською — показуємо як є (сервер сам формує зрозумілі тексти)
  if (/[А-Яа-яІіЇїЄєҐґ]/.test(text)) return text;
  if (API_ERROR_TRANSLATIONS[text]) return API_ERROR_TRANSLATIONS[text];

  if (status === 401) return 'Потрібно увійти в акаунт';
  if (status === 403) return 'Недостатньо прав для цієї дії';
  if (status === 404) return 'Нічого не знайдено';
  if (status === 413) return 'Запит завеликий';
  if (status === 429) return 'Забагато запитів. Спробуйте трохи пізніше';
  if (status >= 500) return 'Сталася помилка на сервері. Спробуйте пізніше';
  return 'Не вдалося виконати запит. Перевірте дані та спробуйте ще раз';
}

async function apiFetch(path, { method = 'GET', body, signal } = {}) {
  const normalizedMethod = String(method || 'GET').toUpperCase();
  const headers = { 'Content-Type': 'application/json' };
  const csrfToken = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(normalizedMethod) ? readCookie(CSRF_COOKIE_NAME) : '';

  if (csrfToken) {
    headers[CSRF_HEADER_NAME] = csrfToken;
  }

  // Таймаут, щоб запит не висів безкінечно; зовнішній signal (скасування запиту сторінкою) теж працює
  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, API_TIMEOUT_MS);
  const abortFromCaller = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', abortFromCaller, { once: true });
  }

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: normalizedMethod,
      headers,
      credentials: 'include',
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (fetchError) {
    if (timedOut) {
      const error = new Error('Сервер не відповідає. Спробуйте ще раз за хвилину');
      error.code = 'TIMEOUT';
      throw error;
    }
    // скасування самою сторінкою (перехід, новий запит) — не помилка для користувача
    if (fetchError?.name === 'AbortError') throw fetchError;
    const error = new Error('Немає зʼєднання з сервером. Перевірте інтернет і спробуйте ще раз');
    error.code = 'NETWORK';
    throw error;
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', abortFromCaller);
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(localizeApiError(payload?.error, response.status));
    error.status = response.status;
    error.payload = payload;
    throw error;
  }

  return payload;
}

export function normalizeProduct(row) {
  return {
    id: row.id,
    // у назвах з 1С бувають подвійні пробіли ("Samsung  A57")
    name: String(row.name || '').replace(/\s+/g, ' ').trim(),
    // чиста назва моделі без памʼяті/кольору (для карток каталогу); сервер віддає лише у списках
    modelName: row.model_name ? String(row.model_name).replace(/\s+/g, ' ').trim() : '',
    colorCount: toNumber(row.color_count, 1),
    memoryCount: toNumber(row.memory_count, 1),
    priceFrom: row.price_from == null ? null : toNumber(row.price_from),
    slug: row.slug || String(row.id),
    category: row.category || 'other',
    brand: row.brand || 'Unknown',
    price: toNumber(row.price),
    oldPrice: row.old_price == null ? null : toNumber(row.old_price),
    rating: toNumber(row.rating, 0),
    reviews: toNumber(row.reviews_count, 0),
    image: row.image_url || NO_PHOTO_URL,
    badge: row.badge || null,
    inStock: toNumber(row.stock_quantity, 0) > 0 && row.is_active !== false,
    stock: toNumber(row.stock_quantity, 0),
    isActive: row.is_active !== false,
    specs: row.specs || null,
    description: row.description || '',
    features: Array.isArray(row.features) ? row.features : [],
    images: Array.isArray(row.images) && row.images.length ? row.images : [row.image_url].filter(Boolean),
    colors: Array.isArray(row.colors) ? row.colors : [],
    storage: Array.isArray(row.storage_options) ? row.storage_options : [],
    createdAt: row.created_at,
  };
}

function buildProductQuery(filters = {}, pagination = {}) {
  const query = new URLSearchParams();

  appendFilterValue(query, 'search', filters.search);
  appendFilterValue(query, 'category', filters.category);
  appendFilterValue(query, 'brand', filters.brand);
  appendFilterValue(query, 'storage', filters.storage);
  appendFilterValue(query, 'ram', filters.ram);
  appendFilterValue(query, 'model', filters.model);
  appendFilterValue(query, 'color', filters.color);
  appendFilterValue(query, 'screen', filters.screen);
  appendFilterValue(query, 'displayType', filters.displayType);
  appendFilterValue(query, 'resolution', filters.resolution);
  appendFilterValue(query, 'refreshRate', filters.refreshRate);
  appendFilterValue(query, 'battery', filters.battery);
  appendFilterValue(query, 'camera', filters.camera);
  appendFilterValue(query, 'processor', filters.processor);
  appendFilterValue(query, 'fastCharging', filters.fastCharging);
  appendFilterValue(query, 'fiveG', filters.fiveG);
  appendFilterValue(query, 'nfc', filters.nfc);
  appendFilterValue(query, 'os', filters.os);
  appendFilterValue(query, 'year', filters.year);
  appendFilterValue(query, 'type', filters.type);
  appendFilterValue(query, 'compatibility', filters.compatibility);
  appendFilterValue(query, 'power', filters.power);
  appendFilterValue(query, 'connection', filters.connection);
  appendFilterValue(query, 'availability', filters.availability);
  appendFilterValue(query, 'deviceType', filters.deviceType);
  appendFilterValue(query, 'series', filters.series);
  appendFilterValue(query, 'screenSize', filters.screenSize);
  appendFilterValue(query, 'memoryCardSupport', filters.memoryCardSupport);
  appendFilterValue(query, 'memoryCardMax', filters.memoryCardMax);
  appendFilterValue(query, 'charging', filters.charging);
  appendFilterValue(query, 'chargingPower', filters.chargingPower);
  appendFilterValue(query, 'mainCamera', filters.mainCamera);
  appendFilterValue(query, 'frontCamera', filters.frontCamera);
  appendFilterValue(query, 'simCount', filters.simCount);
  appendFilterValue(query, 'simType', filters.simType);
  appendFilterValue(query, 'network', filters.network);
  appendFilterValue(query, 'wireless', filters.wireless);
  appendFilterValue(query, 'connector', filters.connector);
  appendFilterValue(query, 'biometrics', filters.biometrics);
  appendFilterValue(query, 'bodyMaterial', filters.bodyMaterial);
  appendFilterValue(query, 'package', filters.package);
  appendFilterValue(query, 'warranty', filters.warranty);
  appendFilterValue(query, 'features', filters.features);
  appendFilterValue(query, 'inStock', filters.inStock);
  appendFilterValue(query, 'priceFrom', filters.priceFrom);
  appendFilterValue(query, 'priceTo', filters.priceTo);
  appendPagination(query, pagination);

  return query;
}

export async function fetchProductsPage(filters = {}, pagination = {}) {
  const query = buildProductQuery(filters, pagination);
  const qs = query.toString();
  const payload = await apiFetch(`/api/products${qs ? `?${qs}` : ''}`);

  return {
    products: (payload.products || []).map(normalizeProduct),
    ...normalizePagination(payload.pagination, (payload.products || []).length, pagination.pageSize || 12),
  };
}

export async function fetchProducts(filters = {}) {
  const { products } = await fetchProductsPage(filters, { page: 1, pageSize: 12 });
  return products;
}

/** Значення фільтрів (бренд, пам'ять, RAM, 5G, NFC) з кількістю товарів по всій категорії. */
export async function fetchProductFacets(category = 'all') {
  const query = new URLSearchParams();
  if (category && category !== 'all') query.set('category', category);
  const payload = await apiFetch(`/api/products/facets${query.toString() ? `?${query.toString()}` : ''}`);
  const list = (items) => (items || []).map((item) => ({ value: String(item.value), count: toNumber(item.count, 0) }));
  return {
    total: toNumber(payload.total, 0),
    brand: list(payload.brand),
    storage: list(payload.storage),
    ram: list(payload.ram),
    fiveG: { true: toNumber(payload.fiveG?.true, 0), false: toNumber(payload.fiveG?.false, 0) },
    nfc: { true: toNumber(payload.nfc?.true, 0), false: toNumber(payload.nfc?.false, 0) },
  };
}

export async function fetchProductCategories() {
  const payload = await apiFetch('/api/products/categories');
  return (payload.categories || [])
    .map((category) => String(category || '').trim())
    .filter(Boolean);
}

/** items: елементи кошика ({ productId, quantity }). Повертає { canFulfill, stores: [{ id, name, address, ready }] }. */
export async function fetchPickupAvailability(items = []) {
  const merged = new Map();
  for (const item of items) {
    const id = String(item?.productId ?? '').trim();
    if (id) merged.set(id, (merged.get(id) || 0) + Math.max(1, Number(item.quantity) || 1));
  }
  if (!merged.size) return { canFulfill: false, stores: [] };

  const query = new URLSearchParams({ items: [...merged].map(([id, quantity]) => `${id}:${quantity}`).join(',') });
  const payload = await apiFetch(`/api/pickup-availability?${query.toString()}`);
  return { canFulfill: Boolean(payload.canFulfill), stores: payload.stores || [] };
}

export async function fetchHomeSummary() {
  const payload = await apiFetch('/api/home-summary');
  return {
    brands: payload.brands || [],
    stores: payload.stores || [],
    totalProducts: toNumber(payload.totalProducts, 0),
    minPrice: payload.minPrice == null ? null : toNumber(payload.minPrice),
  };
}

export async function fetchStores() {
  const payload = await apiFetch('/api/stores');
  return (payload.stores || []).map((store) => ({
    id: String(store.id || '').trim(),
    name: store.name || '',
    address: store.address || '',
    isActive: store.is_active !== false,
  })).filter((store) => store.id);
}

export async function fetchStoreProductsPage(storeId, pagination = {}) {
  const normalizedStoreId = String(storeId || '').trim();
  if (!normalizedStoreId) {
    return {
      store: null,
      products: [],
      ...normalizePagination(null, 0, pagination.pageSize || 12),
    };
  }

  const query = new URLSearchParams();
  appendPagination(query, pagination);

  const payload = await apiFetch(`/api/stores/${encodeURIComponent(normalizedStoreId)}/products?${query.toString()}`);
  return {
    store: payload.store || null,
    products: (payload.products || []).map((product) => ({
      ...normalizeProduct(product),
      storeStock: toNumber(product.store_stock_quantity ?? product.stock_quantity, 0),
      storeId: product.store_id || normalizedStoreId,
    })),
    ...normalizePagination(payload.pagination, (payload.products || []).length, pagination.pageSize || 12),
  };
}

/** Усі товари в наявності в магазинах (storeId необов'язковий). У кожного товару storeStock = [{ storeId, name, quantity }]. */
export async function fetchProductsInStores({ storeId = '' } = {}, pagination = {}) {
  const query = new URLSearchParams();
  appendPagination(query, pagination);
  if (storeId) query.set('storeId', storeId);

  const payload = await apiFetch(`/api/store-products?${query.toString()}`);
  return {
    products: (payload.products || []).map((product) => ({
      ...normalizeProduct(product),
      storeStock: Array.isArray(product.store_stock) ? product.store_stock : [],
    })),
    ...normalizePagination(payload.pagination, (payload.products || []).length, pagination.pageSize || 12),
  };
}

export async function fetchSiteSettings() {
  const payload = await apiFetch('/api/site-settings');
  return {
    homePage: {
      homeAccessoryCategories: Array.isArray(payload?.homePage?.homeAccessoryCategories)
        ? payload.homePage.homeAccessoryCategories.map((category) => String(category || '').trim()).filter(Boolean).slice(0, 3)
        : [],
    },
  };
}

export async function fetchProductByIdOrSlug(idOrSlug) {
  try {
    const payload = await apiFetch(`/api/products/${encodeURIComponent(String(idOrSlug))}`);
    if (!payload.product) return null;
    return {
      ...normalizeProduct(payload.product),
      storeStock: payload.storeStock || [],
      // усі варіанти моделі (колір, пам'ять) разом із самим товаром; у кожного свій slug, ціна й наявність
      variants: (payload.variants || []).map((item) => ({
        id: item.id,
        slug: item.slug || String(item.id),
        color: item.color || '',
        memory: item.memory || '',
        price: toNumber(item.price),
        stock: toNumber(item.stock, 0),
        image: item.image || null,
      })),
    };
  } catch (error) {
    if (String(error?.message || '').toLowerCase().includes('not found')) return null;
    throw error;
  }
}

export async function fetchProductReviews(productId) {
  const payload = await apiFetch(`/api/products/${encodeURIComponent(String(productId))}/reviews`);
  return {
    reviews: (payload.reviews || []).map((review) => ({
      id: review.id,
      name: review.author_name,
      rating: toNumber(review.rating),
      text: review.body,
      createdAt: review.created_at,
    })),
    count: toNumber(payload.summary?.count, 0),
    average: toNumber(payload.summary?.average, 0),
  };
}

/** status: pending | published | rejected | all */
export async function fetchAdminReviews(status = 'pending') {
  const payload = await apiFetch(`/api/admin/reviews?status=${encodeURIComponent(status)}`);
  return {
    reviews: (payload.reviews || []).map((review) => ({
      id: review.id,
      name: review.author_name,
      rating: toNumber(review.rating),
      text: review.body,
      status: review.status,
      createdAt: review.created_at,
      product: review.product ? { id: review.product.id, name: review.product.name, slug: review.product.slug || String(review.product.id) } : null,
    })),
    counts: payload.counts || {},
  };
}

export async function updateAdminReviewStatus(reviewId, status) {
  return apiFetch(`/api/admin/reviews/${encodeURIComponent(String(reviewId))}`, { method: 'PATCH', body: { status } });
}

export async function deleteAdminReview(reviewId) {
  return apiFetch(`/api/admin/reviews/${encodeURIComponent(String(reviewId))}`, { method: 'DELETE' });
}

export async function submitProductReview(productId, { name, rating, text }) {
  return apiFetch(`/api/products/${encodeURIComponent(String(productId))}/reviews`, {
    method: 'POST',
    body: { name, rating, text },
  });
}

export async function fetchAdminProductsPage({
  searchTerm = '',
  category = 'all',
  priceFrom = '',
  priceTo = '',
  stockStatuses = [],
  page = 1,
  pageSize = 20,
} = {}) {
  const query = new URLSearchParams();
  if (searchTerm.trim()) query.set('search', searchTerm.trim());
  if (category && category !== 'all') query.set('category', category);
  if (String(priceFrom).trim()) query.set('priceFrom', String(priceFrom).trim());
  if (String(priceTo).trim()) query.set('priceTo', String(priceTo).trim());
  appendFilterValue(query, 'stockStatus', stockStatuses);
  appendPagination(query, { page, pageSize });

  const payload = await apiFetch(`/api/admin/products?${query.toString()}`);
  return {
    products: (payload.products || []).map(normalizeProduct),
    ...normalizePagination(payload.pagination, (payload.products || []).length, pageSize),
  };
}

export async function fetchAdminProducts(searchTerm = '') {
  const { products } = await fetchAdminProductsPage({ searchTerm, page: 1, pageSize: 200 });
  return products;
}

export async function fetchAdminOrdersPage({
  searchTerm = '',
  status = 'all',
  pickupStore = 'all',
  page = 1,
  pageSize = 20,
} = {}) {
  const query = new URLSearchParams();
  if (searchTerm.trim()) query.set('search', searchTerm.trim());
  appendFilterValue(query, 'status', status && status !== 'all' ? status : null);
  if (pickupStore && pickupStore !== 'all') query.set('pickupStore', pickupStore);
  appendPagination(query, { page, pageSize });

  const payload = await apiFetch(`/api/admin/orders?${query.toString()}`);

  return {
    orders: (payload.orders || []).map((row) => ({
      id: row.id,
      orderNumber: row.order_number || `ORD-${row.id}`,
      customer: row.customer_name || 'Unknown',
      email: row.customer_email || '-',
      phone: row.customer_phone || '-',
      paymentMethod: row.payment_method || '-',
      paymentProvider: row.payment_provider || '',
      transactionId: row.transaction_id || '',
      paymentStatus: String(row.payment_status || ''),
      paidAt: row.paid_at || null,
      refundStatus: String(row.refund_status || ''),
      refundAmount: toNumber(row.refund_amount, 0),
      refundedAt: row.refunded_at || null,
      refundReason: row.refund_reason || '',
      deliveryMethod: row.delivery_method || '-',
      pickupStore: row.shipping_city || '',
      pickupAddress: row.shipping_branch || '',
      shipping: {
        city: row.shipping_city || '',
        branch: row.shipping_branch || '',
        cityRef: row.shipping_city_ref || '',
        warehouseRef: row.shipping_warehouse_ref || '',
        street: row.shipping_street || '',
        house: row.shipping_house || '',
        apt: row.shipping_apt || '',
      },
      date: row.created_at,
      total: toNumber(row.total_amount),
      status: normalizeOrderStatus(row.status),
      items: toNumber(row.items_count, 0),
      itemsDetailed: (row.order_items || []).map((item) => ({
        id: item.id,
        name: item.product_name || 'Item',
        image: item.product_image || NO_PHOTO_URL,
        quantity: toNumber(item.quantity, 1),
        price: toNumber(item.price, 0),
        color: item.selected_color || '',
        storage: item.selected_storage || '',
      })),
    })),
    ...normalizePagination(payload.pagination, (payload.orders || []).length, pageSize),
  };
}

export async function fetchAdminOrders(searchTerm = '', status = 'all', pickupStore = 'all') {
  const { orders } = await fetchAdminOrdersPage({ searchTerm, status, pickupStore, page: 1, pageSize: 200 });
  return orders;
}

export async function createAdminProduct(productData) {
  const payload = await apiFetch('/api/admin/products', {
    method: 'POST',
    body: productData,
  });
  return payload.product ? normalizeProduct(payload.product) : null;
}

export async function updateAdminProduct(productId, productData) {
  const normalizedProductId = toProductId(productId);
  if (!normalizedProductId) throw new Error('Invalid product id');

  const payload = await apiFetch(`/api/admin/products/${encodeURIComponent(String(normalizedProductId))}`, {
    method: 'PATCH',
    body: productData,
  });
  return payload.product ? normalizeProduct(payload.product) : null;
}

export async function deleteAdminProduct(productId) {
  const normalizedProductId = toProductId(productId);
  if (!normalizedProductId) throw new Error('Invalid product id');

  return apiFetch(`/api/admin/products/${encodeURIComponent(String(normalizedProductId))}`, {
    method: 'DELETE',
  });
}

export async function uploadProductDescriptionImage({ imageBase64, slugHint = 'description' }) {
  const payload = await apiFetch('/api/admin/product-description-images', {
    method: 'POST',
    body: {
      imageBase64,
      slugHint,
    },
  });

  return String(payload?.imageUrl || '');
}

export async function fetchAdminDashboardData() {
  const payload = await apiFetch('/api/admin/dashboard');
  const products = payload.products || [];
  const orders = payload.orders || [];

  const totalRevenue = orders.reduce((acc, o) => acc + toNumber(o.total_amount), 0);
  const pendingOrders = orders.filter((o) => normalizeOrderStatus(o.status) === 'Очікує').length;

  const recentOrders = orders.slice(0, 5).map((o) => ({
    id: o.id,
    orderNumber: o.order_number || `ORD-${o.id}`,
    customer: o.customer_name || 'Unknown',
    total: toNumber(o.total_amount),
    status: normalizeOrderStatus(o.status),
    deliveryMethod: o.delivery_method || '',
    deliveryMethodKey: normalizeDeliveryMethodKey(o.delivery_method),
    pickupStore: o.shipping_city || '',
    pickupAddress: o.shipping_branch || '',
    createdAt: o.created_at,
  }));

  const now = new Date();
  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setDate(now.getDate() - 6);

  const dayLabels = ['Нд', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const chartMap = new Map();

  for (let i = 0; i < 7; i += 1) {
    const d = new Date(sevenDaysAgo);
    d.setDate(sevenDaysAgo.getDate() + i);
    const key = d.toISOString().slice(0, 10);
    chartMap.set(key, { name: dayLabels[d.getDay()], total: 0 });
  }

  orders.forEach((o) => {
    const createdAt = new Date(o.created_at);
    if (Number.isNaN(createdAt.getTime())) return;
    const key = createdAt.toISOString().slice(0, 10);
    if (chartMap.has(key)) chartMap.get(key).total += toNumber(o.total_amount);
  });

  return {
    totalRevenue,
    totalOrders: orders.length,
    pendingOrders,
    totalCustomers: new Set(orders.map((o) => o.customer_email || o.customer_name || o.id)).size,
    activeProducts: products.filter((p) => p.is_active !== false).length,
    lowStockProducts: products.filter((p) => toNumber(p.stock_quantity, 0) > 0 && toNumber(p.stock_quantity, 0) <= 10).length,
    chartData: Array.from(chartMap.values()),
    recentOrders,
  };
}

export async function fetchAdminCustomers(searchTerm = '') {
  const query = new URLSearchParams();
  if (searchTerm.trim()) query.set('search', searchTerm.trim());
  const payload = await apiFetch(`/api/admin/customers?${query.toString()}`);

  return (payload.customers || []).map((row) => ({
    id: row.id,
    name: `${row.first_name || ''} ${row.last_name || ''}`.trim() || 'Customer',
    email: row.email || '',
    phone: row.phone || '-',
    orders: toNumber(row.orders_count, 0),
    spent: toNumber(row.spent, 0),
    lastActive: row.last_active,
  }));
}

export async function fetchAdminAnalyticsData() {
  return apiFetch('/api/admin/analytics');
}

export async function fetchAdminSettings() {
  return apiFetch('/api/admin/settings');
}

export async function updateAdminHomePageSettings({ homeAccessoryCategories = [] } = {}) {
  return apiFetch('/api/admin/settings/home-page', {
    method: 'PATCH',
    body: {
      homeAccessoryCategories,
    },
  });
}

export async function syncAdminBasOData(scope = 'all') {
  return apiFetch('/api/admin/integrations/bas/sync', {
    method: 'POST',
    body: {
      scope,
    },
  });
}

export async function fetchAdminPromotions() {
  const payload = await apiFetch('/api/admin/promotions');
  return Array.isArray(payload.promotions) ? payload.promotions : [];
}

export async function createAdminPromotion({ code, discountPercent, isActive = true }) {
  const payload = await apiFetch('/api/admin/promotions', {
    method: 'POST',
    body: {
      code,
      discountPercent,
      isActive,
    },
  });

  return Array.isArray(payload.promotions) ? payload.promotions : [];
}

export async function updateAdminPromotion(promotionId, { code, discountPercent, isActive }) {
  const payload = await apiFetch(`/api/admin/promotions/${encodeURIComponent(String(promotionId))}`, {
    method: 'PATCH',
    body: {
      code,
      discountPercent,
      isActive,
    },
  });

  return Array.isArray(payload.promotions) ? payload.promotions : [];
}

export async function deleteAdminPromotion(promotionId) {
  const payload = await apiFetch(`/api/admin/promotions/${encodeURIComponent(String(promotionId))}`, {
    method: 'DELETE',
  });

  return Array.isArray(payload.promotions) ? payload.promotions : [];
}

export async function createOrder({
  userId = null,
  customerName,
  customerEmail,
  customerPhone,
  paymentMethod,
  paymentMethodKey,
  deliveryMethod,
  deliveryMethodKey,
  shipping,
  items,
  subtotal,
  promoCode,
  idempotencyKey,
}) {
  const payload = await apiFetch('/api/orders/create', {
    method: 'POST',
    body: {
      userId,
      customerName,
      customerEmail,
      customerPhone,
      paymentMethod,
      paymentMethodKey,
      deliveryMethod,
      deliveryMethodKey,
      shipping,
      items,
      subtotal,
      promoCode,
      idempotencyKey,
    },
  });

  return {
    id: payload.id,
    orderNumber: payload.orderNumber || `ML-${payload.id}`,
    status: normalizeOrderStatus(payload.status),
    total: toNumber(payload.total),
    subtotal: toNumber(payload.subtotal),
    discountAmount: toNumber(payload.discountAmount),
    deliveryCost: toNumber(payload.deliveryCost),
    createdAt: payload.createdAt,
  };
}

export async function createPaymentSession({
  userId = null,
  customerName,
  customerEmail,
  customerPhone,
  paymentMethod,
  paymentMethodKey,
  deliveryMethod,
  deliveryMethodKey,
  shipping,
  items,
  promoCode,
  idempotencyKey,
  successUrl,
}) {
  const payload = await apiFetch('/api/payments/liqpay/create-session', {
    method: 'POST',
    body: {
      userId,
      customerName,
      customerEmail,
      customerPhone,
      paymentMethod,
      paymentMethodKey,
      deliveryMethod,
      deliveryMethodKey,
      shipping,
      items,
      promoCode,
      idempotencyKey,
      successUrl,
    },
  });

  return {
    orderNumber: payload.orderNumber || '',
    checkoutUrl: payload.checkoutUrl,
    data: payload.data,
    signature: payload.signature,
  };
}

export async function fetchMyOrders() {
  const payload = await apiFetch('/api/orders/my');
  return (payload.orders || []).map((order) => {
    const firstItem = order.order_items?.[0];
    const deliveryKey = normalizeDeliveryMethodKey(order.delivery_method);
    const deliveryLabel = deliveryKey === 'pickup'
      ? [order.shipping_city, order.shipping_branch].filter(Boolean).join(', ') || 'Самовивіз'
      : deliveryKey === 'courier'
        ? [order.shipping_city, order.shipping_street, order.shipping_house].filter(Boolean).join(', ') || 'Курʼєр'
        : [order.shipping_city, order.shipping_branch].filter(Boolean).join(', ') || 'Нова Пошта';

    return {
      id: order.id,
      orderNumber: order.order_number || `ML-${order.id}`,
      date: order.created_at,
      total: toNumber(order.total_amount),
      status: normalizeOrderStatus(order.status),
      paymentMethod: order.payment_method || '',
      paymentProvider: order.payment_provider || '',
      transactionId: order.transaction_id || '',
      paymentStatus: String(order.payment_status || ''),
      paidAt: order.paid_at || null,
      refundStatus: String(order.refund_status || ''),
      refundAmount: toNumber(order.refund_amount, 0),
      refundedAt: order.refunded_at || null,
      refundReason: order.refund_reason || '',
      itemsCount: toNumber(order.items_count, 0),
      previewImage: firstItem?.product_image || NO_PHOTO_URL,
      deliveryLabel,
      deliveryMethod: order.delivery_method || '',
      deliveryMethodKey: deliveryKey,
      shipping: {
        city: order.shipping_city || '',
        branch: order.shipping_branch || '',
        street: order.shipping_street || '',
        house: order.shipping_house || '',
        apt: order.shipping_apt || '',
      },
    };
  });
}

export async function cancelMyOrder(orderId, reason = '') {
  const normalizedId = Number(orderId);
  if (!Number.isFinite(normalizedId) || normalizedId <= 0) throw new Error('Invalid order id');

  const payload = await apiFetch(`/api/orders/${encodeURIComponent(String(Math.floor(normalizedId)))}/cancel`, {
    method: 'PATCH',
    body: {
      reason: String(reason || '').trim(),
    },
  });

  return {
    ok: Boolean(payload?.ok),
    action: String(payload?.action || ''),
    customerMessage: String(payload?.customerMessage || ''),
    status: normalizeOrderStatus(payload?.order?.status || payload?.status),
    paymentStatus: String(payload?.order?.payment_status || ''),
    refundStatus: String(payload?.order?.refund_status || ''),
    refundAmount: toNumber(payload?.order?.refund_amount, 0),
    refundedAt: payload?.order?.refunded_at || null,
    refundReason: payload?.order?.refund_reason || '',
    previousStatus: normalizeOrderStatus(payload?.previousStatus),
    alreadyCancelled: Boolean(payload?.alreadyCancelled),
  };
}

export async function fetchPublicOrderStatus(orderNumber) {
  const normalizedOrderNumber = String(orderNumber || '').trim();
  if (!normalizedOrderNumber) throw new Error('Order number is required');

  const payload = await apiFetch(`/api/orders/status/${encodeURIComponent(normalizedOrderNumber)}`);

  return {
    kind: payload?.kind || 'order',
    orderCreated: Boolean(payload?.orderCreated),
    paymentState: String(payload?.paymentState || ''),
    providerStatus: String(payload?.providerStatus || ''),
    orderNumber: payload?.orderNumber || normalizedOrderNumber,
    status: String(payload?.status || ''),
    normalizedStatus: normalizeOrderStatus(payload?.status),
    paymentStatus: String(payload?.paymentStatus || ''),
    refundStatus: String(payload?.refundStatus || ''),
    paymentMethod: payload?.paymentMethod || '',
    deliveryMethod: payload?.deliveryMethod || '',
    createdAt: payload?.createdAt || null,
  };
}

export async function markOrderAsDelivered(orderId) {
  const normalizedId = Number(orderId);
  if (!Number.isFinite(normalizedId) || normalizedId <= 0) throw new Error('Invalid order id');

  const payload = await apiFetch(`/api/admin/orders/${encodeURIComponent(String(Math.floor(normalizedId)))}/mark-delivered`, {
    method: 'PATCH',
  });

  return {
    ok: Boolean(payload?.ok),
    status: normalizeOrderStatus(payload?.order?.status || payload?.status),
    paymentStatus: String(payload?.order?.payment_status || ''),
    paidAt: payload?.order?.paid_at || null,
    previousStatus: normalizeOrderStatus(payload?.previousStatus),
    alreadyDelivered: Boolean(payload?.alreadyDelivered),
    isPickupOrder: Boolean(payload?.isPickupOrder),
  };
}

export async function markAdminOrderAsPaid(orderId) {
  const normalizedId = Number(orderId);
  if (!Number.isFinite(normalizedId) || normalizedId <= 0) throw new Error('Invalid order id');

  const payload = await apiFetch(`/api/admin/orders/${encodeURIComponent(String(Math.floor(normalizedId)))}/mark-paid`, {
    method: 'PATCH',
  });

  return {
    ok: Boolean(payload?.ok),
    status: normalizeOrderStatus(payload?.order?.status || payload?.status),
    paymentStatus: String(payload?.order?.payment_status || ''),
    paidAt: payload?.order?.paid_at || null,
    previousPaymentStatus: String(payload?.previousPaymentStatus || ''),
  };
}

export async function cancelAdminOrder(orderId, reason = '') {
  const normalizedId = Number(orderId);
  if (!Number.isFinite(normalizedId) || normalizedId <= 0) throw new Error('Invalid order id');

  const payload = await apiFetch(`/api/admin/orders/${encodeURIComponent(String(Math.floor(normalizedId)))}/cancel`, {
    method: 'PATCH',
    body: {
      reason: String(reason || '').trim(),
    },
  });

  return {
    ok: Boolean(payload?.ok),
    action: String(payload?.action || ''),
    customerMessage: String(payload?.customerMessage || ''),
    status: normalizeOrderStatus(payload?.order?.status || payload?.status),
    paymentStatus: String(payload?.order?.payment_status || ''),
    refundStatus: String(payload?.order?.refund_status || ''),
    refundAmount: toNumber(payload?.order?.refund_amount, 0),
    refundedAt: payload?.order?.refunded_at || null,
    refundReason: payload?.order?.refund_reason || '',
    previousStatus: normalizeOrderStatus(payload?.previousStatus),
    alreadyCancelled: Boolean(payload?.alreadyCancelled),
  };
}

export async function refundAdminOrder(orderId, reason = '') {
  const normalizedId = Number(orderId);
  if (!Number.isFinite(normalizedId) || normalizedId <= 0) throw new Error('Invalid order id');

  const payload = await apiFetch(`/api/admin/orders/${encodeURIComponent(String(Math.floor(normalizedId)))}/refund`, {
    method: 'PATCH',
    body: {
      reason: String(reason || '').trim(),
    },
  });

  return {
    ok: Boolean(payload?.ok),
    action: String(payload?.action || ''),
    customerMessage: String(payload?.customerMessage || ''),
    status: normalizeOrderStatus(payload?.order?.status || payload?.status),
    paymentStatus: String(payload?.order?.payment_status || ''),
    refundStatus: String(payload?.order?.refund_status || ''),
    refundAmount: toNumber(payload?.order?.refund_amount, 0),
    refundedAt: payload?.order?.refunded_at || null,
    refundReason: payload?.order?.refund_reason || '',
    alreadyRefunded: Boolean(payload?.alreadyRefunded),
  };
}

export async function createContactMessage({ name, email, subject, message }) {
  await apiFetch('/api/contact-messages', {
    method: 'POST',
    body: {
      name: (name || '').trim(),
      email: (email || '').trim(),
      subject: (subject || '').trim(),
      message: (message || '').trim(),
    },
  });
}

export async function forgotPassword(identifier) {
  return apiFetch('/api/auth/forgot-password', {
    method: 'POST',
    body: { identifier: String(identifier || '').trim() },
  });
}

export async function validateResetToken(token) {
  return apiFetch(`/api/auth/reset-password/validate?token=${encodeURIComponent(String(token || '').trim())}`);
}

export async function resetPassword(token, password) {
  return apiFetch('/api/auth/reset-password', {
    method: 'POST',
    body: {
      token: String(token || '').trim(),
      password: String(password || ''),
    },
  });
}

export async function fetchFavorites() {
  const payload = await apiFetch('/api/favorites');
  return (payload.favorites || [])
    .filter((item) => item?.product)
    .map((item) => ({
      ...normalizeProduct(item.product),
      favoriteId: item.id,
      favoritedAt: item.created_at,
    }));
}

export async function addFavorite(productId) {
  const normalizedProductId = toProductId(productId);
  if (!normalizedProductId) throw new Error('Invalid product id');

  const payload = await apiFetch('/api/favorites', {
    method: 'POST',
    body: { productId: normalizedProductId },
  });

  return payload.favorite || null;
}

export async function removeFavorite(productId) {
  const normalizedProductId = toProductId(productId);
  if (!normalizedProductId) throw new Error('Invalid product id');

  return apiFetch(`/api/favorites/${encodeURIComponent(String(normalizedProductId))}`, {
    method: 'DELETE',
  });
}

export async function updateMyProfile({ firstName, lastName, email, phone }) {
  return apiFetch('/api/account/profile', {
    method: 'PATCH',
    body: {
      firstName: String(firstName || '').trim(),
      lastName: String(lastName || '').trim(),
      email: String(email || '').trim(),
      phone: String(phone || '').trim(),
    },
  });
}

export async function validatePromoCode(code) {
  return apiFetch('/api/promotions/validate', {
    method: 'POST',
    body: {
      code: String(code || '').trim(),
    },
  });
}

export { API_BASE };
