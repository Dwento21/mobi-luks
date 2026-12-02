/**
 * Групування кольорових варіантів одного товару.
 * У 1С кожен колір — окрема номенклатура ("Samsung A16 4/128 black", "... grey"). На вітрині це одна картка:
 * у списках показуємо лише один товар групи, а на сторінці товару — перемикач кольорів між братніми товарами.
 *
 * Ключ групи = назва без кольору:
 *  - смартфони: усе до "RAM/ROM" включно ("samsung a16 4/128"), тож різна пам'ять і 4G/5G — різні групи;
 *  - кнопкові (без RAM/ROM): назва, з якої прибрано слова-кольори ("nokia 150 2023").
 */

const COLOR_WORDS = 'black|graphite|blue|gr[ae]y|red|green|teal|orange|purple|violet|pink|white|gold|silver|yellow|mint|khaki|lilac|peach|cyan|titanium|lavender|lime|navy|charcoal|iceblue';
const COLOR_GROUP = new RegExp(`\\b(?:${COLOR_WORDS})\\b(?:\\s*-\\s*\\b(?:${COLOR_WORDS})\\b)*`, 'gi');

const normalize = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();

export function variantGroupKey(name) {
  const text = normalize(name);
  const withMemory = text.match(/^(.*?\b\d{1,2}\s*\/\s*\d{2,4})\s*(?:gb|гб|g(?![a-z]))?(?:\s|$)/i);
  if (withMemory) return withMemory[1].replace(/\s*\/\s*/, '/');
  return text.replace(COLOR_GROUP, ' ').replace(/\s+/g, ' ').trim();
}

export function variantColor(product) {
  const fromField = Array.isArray(product.colors) && product.colors[0] ? String(product.colors[0]).trim() : '';
  if (fromField) return fromField;
  const parsed = String(product.name || '').match(COLOR_GROUP);
  return parsed ? parsed[0] : '';
}

const CACHE_TTL_MS = 30_000;
let cache = { at: 0, groups: new Map(), hiddenIds: [] };

/** Групи активних товарів (кеш на 30 с). groups: ключ -> [{ id, slug, name, color, price, stock, image }], hiddenIds: BigInt-id неголовних варіантів. */
export async function loadVariantGroups(prisma) {
  if (Date.now() - cache.at < CACHE_TTL_MS) return cache;

  const rows = await prisma.product.findMany({
    where: { is_active: true },
    select: { id: true, slug: true, name: true, colors: true, price: true, stock_quantity: true, image_url: true },
    orderBy: { id: 'asc' },
  });

  const groups = new Map();
  for (const row of rows) {
    const key = variantGroupKey(row.name);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({
      id: row.id,
      slug: row.slug || String(row.id),
      name: row.name,
      color: variantColor(row),
      price: Number(row.price),
      stock: row.stock_quantity,
      image: row.image_url,
    });
  }

  // головний варіант групи — перший за id серед тих, що в наявності
  const hiddenIds = [];
  for (const members of groups.values()) {
    members.sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0) || (a.id < b.id ? -1 : 1));
    members.slice(1).forEach((member) => hiddenIds.push(member.id));
  }

  cache = { at: Date.now(), groups, hiddenIds };
  return cache;
}

/** Брати з кольорами групи для товару (разом із ним самим), або [] якщо колір один. */
export async function colorSiblings(prisma, product) {
  const { groups } = await loadVariantGroups(prisma);
  const members = groups.get(variantGroupKey(product.name)) || [];
  if (members.length < 2) return [];
  return [...members].sort((a, b) => (a.id < b.id ? -1 : 1));
}
