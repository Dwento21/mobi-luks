/**
 * Створення замовлень: чернетка з кошика, ціни, промокод, збереження в БД, журнал платежів.
 */
import {
  getDeliveryCost,
  normalizeDeliveryMethodKey,
  calculateCartSubtotal,
  calculateDiscountAmount,
} from '../../lib/commerce.js';
import { roundCurrency } from '../../lib/utils.js';
import {
  createPaymentProviderService,
  PAYMENT_PROVIDER,
  PAYMENT_STATUS,
  REFUND_STATUS,
} from '../payment-provider.js';
import { ORDER_STATUS_PENDING, ONLINE_PAYMENT_PROVIDER } from './config.js';
import {
  normalizePaymentMethodKey,
  isOnlinePaymentMethod,
  normalizePaymentProvider,
  normalizePaymentStatus,
  normalizeRefundStatus,
} from './order-status.js';
import { toNumber, normalizeEmail, normalizePhone, parseProductId, createHttpError } from './common.js';
import { serializeCartItems, normalizeVariantOption, buildResolvedCartItem } from './cart.js';
import {
  generateOrderNumber,
  isNovaPoshtaMethod,
  buildIdempotentOrderNumber,
  serializeShippingData,
} from './order-helpers.js';
import { decrementProductStockForItem, decrementStoreInventory } from './order-stock.js';

export function createOrderService({ prisma, resolvePromoConfig }) {
  async function resolveUniqueOrderNumber() {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const candidate = generateOrderNumber();
      const [existingOrder, existingPendingPayment] = await Promise.all([
        prisma.order.findUnique({
          where: { order_number: candidate },
          select: { id: true },
        }),
        prisma.pendingPayment.findUnique({
          where: { order_number: candidate },
          select: { id: true },
        }),
      ]);
      if (!existingOrder && !existingPendingPayment) return candidate;
    }
    return `ML-${Date.now()}`;
  }

  async function recordPaymentLog({
    tx = prisma,
    orderId = null,
    pendingPaymentId = null,
    provider = null,
    action,
    status,
    amount = null,
    transactionId = null,
    reason = null,
    message = null,
    metadata = null,
  }) {
    if (!action || !status) return null;

    return tx.paymentLog.create({
      data: {
        order_id: orderId,
        pending_payment_id: pendingPaymentId,
        provider: provider || null,
        action: String(action).trim(),
        status: String(status).trim(),
        amount: amount == null ? null : roundCurrency(Math.max(0, toNumber(amount, 0))),
        transaction_id: transactionId || null,
        reason: reason || null,
        message: message || null,
        metadata: metadata || null,
      },
    });
  }

  async function resolveCartItemsFromDatabase(items, tx = prisma) {
    const inputItems = serializeCartItems(items);
    if (inputItems.length === 0) throw createHttpError('Cart is empty');

    const parsedProductIds = inputItems.map((item) => parseProductId(item.productId));
    if (parsedProductIds.some((productId) => !productId)) {
      throw createHttpError('Кошик містить товар без коректного ID', 400);
    }
    const productIds = Array.from(new Set(parsedProductIds));

    const products = await tx.product.findMany({
      where: { id: { in: productIds } },
    });
    const productMap = new Map(products.map((product) => [String(product.id), product]));
    const mergedItems = new Map();

    inputItems.forEach((item) => {
      const productId = parseProductId(item.productId);
      const product = productId ? productMap.get(String(productId)) : null;
      if (!product) {
        throw createHttpError(`Товар із ID ${item.productId || 'невідомо'} не знайдено`, 404);
      }

      const resolved = buildResolvedCartItem(product, item);
      const key = [resolved.productId, resolved.variantSku || '-', normalizeVariantOption(resolved.color), normalizeVariantOption(resolved.storage)].join('__');
      const existing = mergedItems.get(key);
      if (existing) {
        existing.quantity += resolved.quantity;
      } else {
        mergedItems.set(key, resolved);
      }
    });

    const resolvedItems = Array.from(mergedItems.values());

    resolvedItems.forEach((item) => {
      const product = productMap.get(String(item.productId));
      buildResolvedCartItem(product, item);
    });

    return resolvedItems;
  }

  async function validateDraftStockForFulfillment(draft, tx = prisma) {
    const inputItems = Array.isArray(draft?.itemsData) ? draft.itemsData : [];
    if (!inputItems.length) throw createHttpError('Cart is empty');

    const parsedProductIds = inputItems.map((item) => parseProductId(item.productId));
    if (parsedProductIds.some((productId) => !productId)) {
      throw createHttpError('Замовлення містить товар без коректного ID', 400);
    }

    const products = await tx.product.findMany({
      where: { id: { in: Array.from(new Set(parsedProductIds)) } },
    });
    const productMap = new Map(products.map((product) => [String(product.id), product]));

    inputItems.forEach((item) => {
      const product = productMap.get(String(parseProductId(item.productId)));
      if (!product) throw createHttpError(`Товар із ID ${item.productId || 'невідомо'} не знайдено`, 404);
      buildResolvedCartItem(product, item);
    });
  }

  async function refundPendingPaymentWithoutOrder(pendingPayment, { reason = '' } = {}) {
    if (!pendingPayment) return null;

    const normalizedReason = String(reason || 'Оплату отримано, але товару недостатньо на складі').trim();
    const providerService = createPaymentProviderService(ONLINE_PAYMENT_PROVIDER);
    const providerResult = await providerService.refundCapturedPayment({
      orderNumber: pendingPayment.order_number,
      transactionId: pendingPayment.transaction_id,
      amount: pendingPayment.total_amount,
      reason: normalizedReason,
    });

    if (!providerResult?.ok) {
      throw createHttpError('Не вдалося автоматично запустити повернення коштів', 502);
    }

    return prisma.$transaction(async (tx) => {
      const updatedPending = await tx.pendingPayment.update({
        where: { id: pendingPayment.id },
        data: {
          provider: normalizePaymentProvider(providerResult.provider || ONLINE_PAYMENT_PROVIDER),
          transaction_id: providerResult.transactionId || pendingPayment.transaction_id || null,
          provider_status: providerResult.providerStatus || null,
          payment_status: normalizePaymentStatus(providerResult.paymentStatus, PAYMENT_STATUS.REFUND_PENDING),
          status: PAYMENT_STATUS.REFUND_PENDING,
          refund_amount: roundCurrency(Math.max(0, toNumber(providerResult.amount, pendingPayment.total_amount))),
          refund_status: normalizeRefundStatus(providerResult.refundStatus, REFUND_STATUS.PENDING),
          refund_reason: normalizedReason,
          refunded_at: normalizeRefundStatus(providerResult.refundStatus) === REFUND_STATUS.SUCCEEDED ? new Date(providerResult.processedAt || Date.now()) : null,
        },
      });

      await recordPaymentLog({
        tx,
        pendingPaymentId: updatedPending.id,
        provider: normalizePaymentProvider(providerResult.provider || ONLINE_PAYMENT_PROVIDER),
        action: 'auto_refund_without_order',
        status: providerResult.providerStatus || providerResult.paymentStatus || PAYMENT_STATUS.REFUND_PENDING,
        amount: updatedPending.refund_amount,
        transactionId: updatedPending.transaction_id,
        reason: normalizedReason,
        message: 'Автоматично запущено повернення коштів, бо після оплати товару недостатньо на складі',
        metadata: providerResult.raw || null,
      });

      return updatedPending;
    });
  }

  /**
   * Повторює автоповернення коштів, яке не вдалося запустити одразу (оплата є, товару немає, запит до LiqPay впав).
   * Стан зберігається в БД (pending_payments), тож перезапуск сервера нічого не губить.
   * Після maxAttempts невдач один раз викликає onGiveUp — власник має повернути кошти вручну.
   * Розрахований на один інстанс API (як і планувальник 1С).
   */
  async function retryStuckAutoRefunds({ minAgeMs = 5 * 60 * 1000, maxAttempts = 6, onGiveUp = null } = {}) {
    const stuck = await prisma.pendingPayment.findMany({
      where: {
        order_id: null,
        status: 'succeeded',
        refund_status: REFUND_STATUS.PENDING,
        updated_at: { lte: new Date(Date.now() - minAgeMs) },
      },
      orderBy: { updated_at: 'asc' },
      take: 20,
    });

    const result = { retried: 0, succeeded: 0, gaveUp: 0 };
    for (const pending of stuck) {
      const failures = await prisma.paymentLog.count({ where: { pending_payment_id: pending.id, action: 'auto_refund_failed' } });
      if (failures >= maxAttempts) continue;

      result.retried += 1;
      try {
        await refundPendingPaymentWithoutOrder(pending, { reason: pending.refund_reason || '' });
        result.succeeded += 1;
      } catch (error) {
        await recordPaymentLog({
          pendingPaymentId: pending.id,
          provider: ONLINE_PAYMENT_PROVIDER,
          action: 'auto_refund_failed',
          status: 'failed',
          amount: pending.refund_amount,
          transactionId: pending.transaction_id,
          reason: String(error?.message || 'unknown').slice(0, 300),
          message: `Спроба автоповернення №${failures + 1} не вдалася`,
        }).catch(() => {});
        // зсуваємо updated_at, щоб наступна спроба була не раніше ніж через minAgeMs
        await prisma.pendingPayment.update({ where: { id: pending.id }, data: { refund_reason: pending.refund_reason } }).catch(() => {});
        if (failures + 1 >= maxAttempts) {
          result.gaveUp += 1;
          if (typeof onGiveUp === 'function') await Promise.resolve(onGiveUp(pending)).catch(() => {});
        }
      }
    }
    return result;
  }

  async function resolveSafeUserId(userId, tx = prisma) {
    if (!userId) return null;

    const user = await tx.user.findUnique({
      where: { id: String(userId) },
      select: { id: true },
    });

    return user?.id || null;
  }

  async function buildOrderDraftFromPayload(payload, { orderNumber = null, tx = prisma } = {}) {
    const {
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
    } = payload || {};

    const itemsData = await resolveCartItemsFromDatabase(items, tx);

    const customerNameValue = String(customerName || '').trim();
    const normalizedEmail = normalizeEmail(customerEmail);
    const normalizedPhone = normalizePhone(customerPhone);

    if (!customerNameValue || !normalizedEmail) {
      throw createHttpError('customerName and customerEmail are required');
    }

    if (!normalizedPhone) {
      throw createHttpError('Valid phone is required');
    }

    const shippingData = serializeShippingData(shipping);
    const normalizedDeliveryMethod = normalizeDeliveryMethodKey(deliveryMethodKey || deliveryMethod);
    const hasNpRefs = Boolean(shippingData.cityRef || shippingData.warehouseRef);

    // Ключ методу нормалізується (порожній → novaposhta), тож перевірка не залежить від мови/кодування назви
    if (normalizedDeliveryMethod === 'novaposhta' || isNovaPoshtaMethod(deliveryMethod) || hasNpRefs) {
      if (!shippingData.cityRef || !shippingData.warehouseRef || !shippingData.city || !shippingData.branch) {
        throw createHttpError('Nova Poshta delivery requires city and warehouse selection');
      }
    }

    if (normalizedDeliveryMethod === 'pickup' && shippingData.storeId) {
      // магазин самовивозу перевіряємо на сервері: назву й адресу беремо з БД, а не з клієнта
      const pickupStore = await tx.store.findFirst({ where: { id: shippingData.storeId, is_active: true } });
      if (!pickupStore) throw createHttpError('Store not found', 404);
      shippingData.city = pickupStore.name;
      shippingData.branch = pickupStore.address;
    } else {
      shippingData.storeId = '';
    }

    if (normalizedDeliveryMethod === 'pickup' && (!shippingData.city || !shippingData.branch)) {
      throw createHttpError('Pickup requires store selection');
    }

    if (normalizedDeliveryMethod === 'courier' && (!shippingData.city || !shippingData.street || !shippingData.house)) {
      throw createHttpError('Courier delivery requires city, street and house');
    }

    const itemsCount = itemsData.reduce((sum, item) => sum + item.quantity, 0);
    const idempotentOrderNumber = buildIdempotentOrderNumber(idempotencyKey);
    const resolvedOrderNumber = orderNumber || idempotentOrderNumber || await resolveUniqueOrderNumber();
    const promo = await resolvePromoConfig(promoCode);
    const subtotal = calculateCartSubtotal(itemsData);
    const discountAmount = promo.valid ? calculateDiscountAmount(subtotal, promo.discountPercent) : 0;
    const deliveryCost = getDeliveryCost(normalizedDeliveryMethod, subtotal);
    const total = roundCurrency(subtotal - discountAmount + deliveryCost);
    const normalizedPaymentMethodKey = normalizePaymentMethodKey(paymentMethodKey || paymentMethod);
    const paymentProvider = isOnlinePaymentMethod(normalizedPaymentMethodKey) ? ONLINE_PAYMENT_PROVIDER : PAYMENT_PROVIDER.OFFLINE;

    return {
      orderNumber: resolvedOrderNumber,
      safeUserId: await resolveSafeUserId(userId, tx),
      customerName: customerNameValue,
      customerEmail: normalizedEmail,
      customerPhone: normalizedPhone,
      paymentMethod: paymentMethod || paymentMethodKey || null,
      paymentMethodKey: normalizedPaymentMethodKey,
      paymentProvider,
      transactionId: null,
      paymentStatus: PAYMENT_STATUS.PENDING,
      paidAt: null,
      refundedAt: null,
      refundAmount: 0,
      refundStatus: REFUND_STATUS.NONE,
      refundReason: null,
      deliveryMethod: deliveryMethod || deliveryMethodKey || normalizedDeliveryMethod,
      deliveryMethodKey: normalizedDeliveryMethod,
      shippingData,
      itemsData,
      promoCode: promo.valid ? promo.code : '',
      subtotal,
      discountAmount,
      deliveryCost,
      total,
      itemsCount,
    };
  }

  async function persistOrderFromDraft(draft, { tx = prisma, status = ORDER_STATUS_PENDING, decrementStock = true } = {}) {
    if (decrementStock) {
      for (const item of draft.itemsData) {
        await decrementProductStockForItem(tx, item);
      }
      if (draft.shippingData?.storeId) {
        await decrementStoreInventory(tx, draft.shippingData.storeId, draft.itemsData);
      }
    }

    const createdOrder = await tx.order.create({
      data: {
        order_number: draft.orderNumber,
        user_id: draft.safeUserId,
        customer_name: draft.customerName || null,
        customer_email: draft.customerEmail || null,
        customer_phone: draft.customerPhone || null,
        payment_method: draft.paymentMethod || draft.paymentMethodKey || null,
        payment_provider: normalizePaymentProvider(draft.paymentProvider),
        transaction_id: draft.transactionId || null,
        payment_status: normalizePaymentStatus(draft.paymentStatus, PAYMENT_STATUS.PENDING),
        paid_at: draft.paidAt || null,
        refunded_at: draft.refundedAt || null,
        refund_amount: roundCurrency(Math.max(0, toNumber(draft.refundAmount, 0))),
        refund_status: normalizeRefundStatus(draft.refundStatus, REFUND_STATUS.NONE),
        refund_reason: draft.refundReason || null,
        delivery_method: draft.deliveryMethod || draft.deliveryMethodKey || null,
        shipping_city: draft.shippingData?.city || null,
        shipping_branch: draft.shippingData?.branch || null,
        shipping_city_ref: draft.shippingData?.cityRef || null,
        shipping_warehouse_ref: draft.shippingData?.warehouseRef || null,
        shipping_street: draft.shippingData?.street || null,
        shipping_house: draft.shippingData?.house || null,
        shipping_apt: draft.shippingData?.apt || null,
        status,
        total_amount: draft.total,
        items_count: draft.itemsCount,
      },
    });

    if (draft.itemsData.length > 0) {
      await tx.orderItem.createMany({
        data: draft.itemsData.map((item) => ({
          order_id: createdOrder.id,
          product_id: item.productId ? parseProductId(item.productId) : null,
          quantity: item.quantity,
          price: item.price,
          product_name: item.name || 'Product',
          product_image: item.image || null,
          selected_color: item.color || null,
          selected_storage: item.storage || null,
        })),
      });
    }

    return createdOrder;
  }

  return {
    recordPaymentLog,
    validateDraftStockForFulfillment,
    refundPendingPaymentWithoutOrder,
    retryStuckAutoRefunds,
    buildOrderDraftFromPayload,
    persistOrderFromDraft,
  };
}
