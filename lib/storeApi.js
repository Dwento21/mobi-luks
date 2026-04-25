import { normalizeOrderStatus } from '@/lib/orderStatus';
import { normalizeDeliveryMethodKey } from '@/lib/commerce';

const API_BASE = import.meta.env.VITE_PAYMENT_API_URL || 'http://localhost:8787';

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

async function apiFetch(path, { method = 'GET', body, signal } = {}) {
  const headers = { 'Content-Type': 'application/json' };

  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    credentials: 'include',
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'API request failed');
  }

  return payload;
}

export function normalizeProduct(row) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug || String(row.id),
    category: row.category || 'other',
    brand: row.brand || 'Unknown',
    price: toNumber(row.price),
    oldPrice: row.old_price == null ? null : toNumber(row.old_price),
    rating: toNumber(row.rating, 0),
    reviews: toNumber(row.reviews_count, 0),
    image: row.image_url || 'https://placehold.co/800x800?text=No+Image',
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
  const { products } = await fetchProductsPage(filters, { page: 1, pageSize: 500 });
  return products;
}

export async function fetchProductByIdOrSlug(idOrSlug) {
  try {
    const payload = await apiFetch(`/api/products/${encodeURIComponent(String(idOrSlug))}`);
    return payload.product ? normalizeProduct(payload.product) : null;
  } catch (error) {
    if (String(error?.message || '').toLowerCase().includes('not found')) return null;
    throw error;
  }
}

export async function fetchAdminProductsPage({ searchTerm = '', page = 1, pageSize = 20 } = {}) {
  const query = new URLSearchParams();
  if (searchTerm.trim()) query.set('search', searchTerm.trim());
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
  if (status && status !== 'all') query.set('status', status);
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
        image: item.product_image || 'https://placehold.co/120x120?text=Item',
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

export async function fetchAdminDashboardData() {
  const payload = await apiFetch('/api/admin/dashboard');
  const products = payload.products || [];
  const orders = payload.orders || [];

  const totalRevenue = orders.reduce((acc, o) => acc + toNumber(o.total_amount), 0);

  const recentOrders = orders.slice(0, 5).map((o) => ({
    id: o.id,
    orderNumber: o.order_number || `ORD-${o.id}`,
    customer: o.customer_name || 'Unknown',
    total: toNumber(o.total_amount),
    status: normalizeOrderStatus(o.status),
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
      itemsCount: toNumber(order.items_count, 0),
      previewImage: firstItem?.product_image || 'https://placehold.co/200x200?text=Order',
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

export async function markOrderAsDelivered(orderId) {
  const normalizedId = Number(orderId);
  if (!Number.isFinite(normalizedId) || normalizedId <= 0) throw new Error('Invalid order id');

  const payload = await apiFetch(`/api/admin/orders/${encodeURIComponent(String(Math.floor(normalizedId)))}/mark-delivered`, {
    method: 'PATCH',
  });

  return {
    ok: Boolean(payload?.ok),
    status: normalizeOrderStatus(payload?.order?.status || payload?.status),
    previousStatus: normalizeOrderStatus(payload?.previousStatus),
    alreadyDelivered: Boolean(payload?.alreadyDelivered),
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
