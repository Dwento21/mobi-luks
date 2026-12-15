/**
 * Telegram-сповіщення адміністратору про замовлення самовивозу.
 */
import { roundCurrency } from '../../lib/utils.js';
import { PAYMENT_STATUS } from '../payment-provider.js';
import {
  ORDER_STATUS_PICKUP_COMPLETED,
  ORDER_STATUS_CANCELLED,
  ORDER_STATUS_REFUND_PENDING,
  ORDER_STATUS_REFUNDED,
  telegramBotToken,
  telegramAdminChatId,
} from './config.js';
import { normalizeOrderStatusValue, normalizePaymentStatus } from './order-status.js';
import { toNumber } from './common.js';

function formatTelegramAmount(value) {
  const amount = roundCurrency(toNumber(value, 0));
  return `${amount.toFixed(2)} грн`;
}

function formatTelegramPaymentStatus(paymentStatus) {
  const normalized = normalizePaymentStatus(paymentStatus, PAYMENT_STATUS.PENDING);

  if ([PAYMENT_STATUS.PAID, PAYMENT_STATUS.AUTHORIZED].includes(normalized)) {
    return 'Оплачено';
  }

  return 'Очікує на оплату';
}

function formatTelegramOrderStatus(status) {
  const normalized = normalizeOrderStatusValue(status);

  if (normalized === ORDER_STATUS_CANCELLED) {
    return 'СКАСОВАНО';
  }

  if (normalized === ORDER_STATUS_PICKUP_COMPLETED) {
    return 'ВИДАНО';
  }

  if (normalized === ORDER_STATUS_REFUND_PENDING) {
    return 'СКАСОВАНО / ПОВЕРНЕННЯ КОШТІВ';
  }

  if (normalized === ORDER_STATUS_REFUNDED) {
    return 'СКАСОВАНО / КОШТИ ПОВЕРНЕНО';
  }

  return normalized;
}

async function sendTelegramNotification(message) {
  if (!telegramBotToken || !telegramAdminChatId || !message) return { ok: false };

  try {
    const response = await fetch(`https://api.telegram.org/bot${telegramBotToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: telegramAdminChatId,
        text: message,
        disable_web_page_preview: true,
      }),
    });

    if (!response.ok) {
      const payload = await response.text().catch(() => '');
      console.error('[server] telegram notification failed:', payload || response.statusText);
      return { ok: false };
    }

    const payload = await response.json().catch(() => null);
    return {
      ok: true,
      chatId: String(payload?.result?.chat?.id || telegramAdminChatId),
      messageId: Number(payload?.result?.message_id || 0) || null,
    };
  } catch (error) {
    console.error('[server] telegram request failed:', error);
    return { ok: false };
  }
}

async function editTelegramNotification({ chatId, messageId, message }) {
  if (!telegramBotToken || !chatId || !messageId || !message) return { ok: false };

  try {
    const response = await fetch(`https://api.telegram.org/bot${telegramBotToken}/editMessageText`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
        text: message,
        disable_web_page_preview: true,
      }),
    });

    if (!response.ok) {
      const payload = await response.text().catch(() => '');
      if (payload.includes('message is not modified')) {
        return { ok: true, notModified: true };
      }
      console.error('[server] telegram edit failed:', payload || response.statusText);
      return { ok: false };
    }

    return { ok: true };
  } catch (error) {
    console.error('[server] telegram edit request failed:', error);
    return { ok: false };
  }
}

function buildPickupOrderTelegramMessage({
  actionLabel,
  orderNumber,
  pickupStore,
  pickupAddress,
  customerName,
  customerPhone,
  status,
  paymentStatus,
  total,
  isCritical = false,
}) {
  const formattedStatus = status ? formatTelegramOrderStatus(status) : '';
  const isCompletedPickup = normalizeOrderStatusValue(status) === ORDER_STATUS_PICKUP_COMPLETED;

  return [
    isCritical
      ? 'УВАГА! САМОВИВІЗ СКАСОВАНО'
      : isCompletedPickup
        ? 'САМОВИВІЗ ВИДАНО КЛІЄНТУ'
        : 'Самовивіз Мобі-Люкс',
    (isCritical || isCompletedPickup) ? '========================' : '',
    actionLabel ? `Подія: ${actionLabel}` : '',
    orderNumber ? `Замовлення: ${orderNumber}` : '',
    pickupStore ? `Магазин: ${pickupStore}` : '',
    pickupAddress ? `Адреса: ${pickupAddress}` : '',
    customerName ? `Клієнт: ${customerName}` : '',
    customerPhone ? `Телефон: ${customerPhone}` : '',
    formattedStatus ? `Статус: ${formattedStatus}` : '',
    `Оплата: ${formatTelegramPaymentStatus(paymentStatus)}`,
    total != null ? `Сума: ${formatTelegramAmount(total)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function createTelegramService({ prisma }) {
  async function getOrderTelegramMessageTarget(orderNumber) {
    if (!orderNumber) return null;

    try {
      const rows = await prisma.$queryRaw`
      select telegram_chat_id, telegram_message_id
      from public.orders
      where order_number = ${orderNumber}
      limit 1
    `;
      const row = rows?.[0];
      if (!row?.telegram_message_id) return null;

      return {
        chatId: String(row.telegram_chat_id || telegramAdminChatId),
        messageId: Number(row.telegram_message_id),
      };
    } catch (error) {
      if (error?.code === '42703' || String(error?.message || '').includes('telegram_message_id')) {
        return null;
      }
      throw error;
    }
  }

  async function saveOrderTelegramMessageTarget(orderNumber, { chatId, messageId }) {
    if (!orderNumber || !chatId || !messageId) return false;

    try {
      await prisma.$executeRaw`
      update public.orders
      set telegram_chat_id = ${String(chatId)}, telegram_message_id = ${Number(messageId)}
      where order_number = ${orderNumber}
    `;
      return true;
    } catch (error) {
      if (error?.code === '42703' || String(error?.message || '').includes('telegram_message_id')) {
        console.warn('[server] telegram message tracking columns are missing; run database migrations to enable Telegram edits.');
        return false;
      }
      throw error;
    }
  }

  async function upsertOrderTelegramNotification({ orderNumber, message }) {
    if (!telegramBotToken || !telegramAdminChatId || !message) return { ok: false };

    const existingTarget = await getOrderTelegramMessageTarget(orderNumber).catch((error) => {
      console.error('[server] telegram target lookup failed:', error);
      return null;
    });

    if (existingTarget?.messageId) {
      const edited = await editTelegramNotification({
        chatId: existingTarget.chatId,
        messageId: existingTarget.messageId,
        message,
      });
      if (edited.ok) return { ...edited, edited: true };
    }

    const sent = await sendTelegramNotification(message);
    if (sent.ok && sent.messageId) {
      await saveOrderTelegramMessageTarget(orderNumber, sent).catch((error) => {
        console.error('[server] telegram target save failed:', error);
      });
    }

    return { ...sent, edited: false };
  }

  async function notifyPickupOrderEvent(payload) {
    if (!telegramBotToken || !telegramAdminChatId) return { ok: false };
    const message = buildPickupOrderTelegramMessage(payload);
    return upsertOrderTelegramNotification({
      orderNumber: payload.orderNumber,
      message,
    });
  }

  return { notifyPickupOrderEvent, notifyAdmin: sendTelegramNotification };
}
