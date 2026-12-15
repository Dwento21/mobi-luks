import fs from 'node:fs/promises';
import path from 'node:path';
import * as XLSX from 'xlsx';

const ORDER_ARCHIVE_DAYS = 21;
const ARCHIVE_DIR = path.resolve(process.cwd(), 'outputs', 'order-archives');
const ARCHIVE_FILE = path.join(ARCHIVE_DIR, 'orders-over-21-days.xlsx');

function toNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function formatDateTime(value) {
  const parsed = value ? new Date(value) : null;
  if (!parsed || Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleString('uk-UA', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatItems(items = []) {
  return items
    .map((item) => {
      const details = [
        item.product_name || 'Товар',
        item.selected_color ? `Колір: ${item.selected_color}` : '',
        item.selected_storage ? `Памʼять: ${item.selected_storage}` : '',
        `К-сть: ${toNumber(item.quantity, 1)}`,
        `Ціна: ${toNumber(item.price, 0)}`,
      ].filter(Boolean);

      return details.join(' | ');
    })
    .join('\n');
}

function buildArchiveRows(orders = []) {
  return orders.map((order) => ({
    'Номер замовлення': order.order_number || '',
    'Дата створення': formatDateTime(order.created_at),
    'Дата архівації': formatDateTime(order.archived_at),
    'Клієнт': order.customer_name || '',
    'Email': order.customer_email || '',
    'Телефон': order.customer_phone || '',
    'Статус замовлення': order.status || '',
    'Спосіб оплати': order.payment_method || '',
    'Статус оплати': order.payment_status || '',
    'Статус повернення': order.refund_status || '',
    'Сума повернення': toNumber(order.refund_amount, 0),
    'Загальна сума': toNumber(order.total_amount, 0),
    'Доставка': order.delivery_method || '',
    'Місто': order.shipping_city || '',
    'Адреса/відділення': order.shipping_branch || '',
    'Товари': formatItems(order.items || []),
  }));
}

async function exportOrdersToWorkbook(orders) {
  await fs.mkdir(ARCHIVE_DIR, { recursive: true });

  const worksheet = XLSX.utils.json_to_sheet(buildArchiveRows(orders));
  worksheet['!cols'] = [
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 24 },
    { wch: 28 },
    { wch: 18 },
    { wch: 18 },
    { wch: 24 },
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
    { wch: 14 },
    { wch: 18 },
    { wch: 18 },
    { wch: 28 },
    { wch: 70 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Архів замовлень');
  // Запис через буфер: у SheetJS 0.20 ESM-збірка не має доступу до файлової системи (writeFile без set_fs не працює)
  await fs.writeFile(ARCHIVE_FILE, XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }));

  return ARCHIVE_FILE;
}

let archiveInFlight = null;

async function archiveExpiredOrdersImpl(prismaClient, logger = console) {
  const threshold = new Date(Date.now() - ORDER_ARCHIVE_DAYS * 24 * 60 * 60 * 1000);

  const [existingArchivedOrders, expiredOrders] = await Promise.all([
    prismaClient.order.findMany({
      where: {
        archived_at: { not: null },
      },
      include: {
        items: { orderBy: { id: 'asc' } },
      },
      orderBy: [
        { archived_at: 'desc' },
        { created_at: 'desc' },
      ],
    }),
    prismaClient.order.findMany({
      where: {
        archived_at: null,
        created_at: { lte: threshold },
      },
      include: {
        items: { orderBy: { id: 'asc' } },
      },
      orderBy: { created_at: 'asc' },
    }),
  ]);

  if (expiredOrders.length === 0) {
    return {
      archivedCount: 0,
      filePath: existingArchivedOrders.length > 0 ? ARCHIVE_FILE : null,
    };
  }

  const archivedAt = new Date();
  const nextArchivedOrders = [
    ...expiredOrders.map((order) => ({ ...order, archived_at: archivedAt })),
    ...existingArchivedOrders,
  ];

  const filePath = await exportOrdersToWorkbook(nextArchivedOrders);
  const ids = expiredOrders.map((order) => order.id);

  await prismaClient.order.updateMany({
    where: {
      id: { in: ids },
    },
    data: {
      archived_at: archivedAt,
      updated_at: new Date(),
    },
  });

  logger.info?.(`[archive] Archived ${expiredOrders.length} orders older than ${ORDER_ARCHIVE_DAYS} days to ${filePath}`);

  return {
    archivedCount: expiredOrders.length,
    filePath,
  };
}

export async function ensureOrderArchiveUpToDate(prismaClient, logger = console) {
  if (!archiveInFlight) {
    archiveInFlight = archiveExpiredOrdersImpl(prismaClient, logger)
      .catch((error) => {
        logger.error?.('[archive] Failed to archive expired orders:', error);
        throw error;
      })
      .finally(() => {
        archiveInFlight = null;
      });
  }

  return archiveInFlight;
}

export function getOrderArchiveFilePath() {
  return ARCHIVE_FILE;
}

export { ORDER_ARCHIVE_DAYS };
