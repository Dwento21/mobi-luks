/**
 * Групування варіантів одного товару (колір і конфігурація пам'яті).
 * У 1С кожен варіант — окрема номенклатура ("Samsung A16 4/128 black", "... 4/64 blue"). На вітрині це одна картка:
 * у списках показуємо один товар на модель, а на сторінці товару — перемикачі кольору й пам'яті між братніми товарами.
 *
 * Ключі:
 *  - modelKey  — назва без пам'яті й кольору ("samsung a16"), одна картка в каталозі;
 *  - colorKey  — модель + пам'ять без кольору ("samsung a16 4/128"), варіанти лише за кольором;
 *  - кнопкові (без RAM/ROM): modelKey = colorKey = назва без слів-кольорів ("nokia 150 2023").
 */

const COLOR_WORDS = 'black|graphite|blue|gr[ae]y|red|green|teal|orange|purple|violet|pink|white|gold|silver|yellow|mint|khaki|lilac|peach|cyan|titanium|lavender|lime|navy|charcoal|iceblue';
const COLOR_GROUP = new RegExp(`\\b(?:${COLOR_WORDS})\\b(?:\\s*-\\s*\\b(?:${COLOR_WORDS})\\b)*`, 'gi');

const normalize = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();

/** { modelKey, colorKey, memory } для назви товару; memory = "4/128" або '' */
export function variantKeys(name) {
  const text = normalize(name);
  const withMemory = text.match(/^(.*?)\b(\d{1,2})\s*\/\s*(\d{2,4})\s*(?:gb|гб|g(?![a-z]))?(?:\s|$)/i);
  if (withMemory) {
    const model = withMemory[1].replace(/\s+/g, ' ').trim();
    const memory = `${withMemory[2]}/${withMemory[3]}`;
    return { modelKey: model, colorKey: `${model} ${memory}`.trim(), memory };
  }
  const key = text.replace(COLOR_GROUP, ' ').replace(/\s+/g, ' ').trim();
  return { modelKey: key, colorKey: key, memory: '' };
}

export function variantColor(product) {
  const fromField = Array.isArray(product.colors) && product.colors[0] ? String(product.colors[0]).trim() : '';
  if (fromField) return fromField;
  const parsed = String(product.name || '').match(COLOR_GROUP);
  return parsed ? parsed[0] : '';
}

const CACHE_TTL_MS = 30_000;
let cache = { at: 0, byModel: new Map(), hiddenModelIds: [], hiddenColorIds: [] };

const byIdAsc = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Групи активних товарів (кеш на 30 с).
 *  hiddenModelIds — BigInt-id усіх варіантів, крім одного на модель (для каталогу без фільтрів);
 *  hiddenColorIds — усі, крім одного на колір+пам'ять (коли діють фільтри за пам'яттю, ціною тощо).
 */
export async function loadVariantGroups(prisma) {
  if (Date.now() - cache.at < CACHE_TTL_MS) return cache;

  const rows = await prisma.product.findMany({
    where: { is_active: true },
    select: { id: true, slug: true, name: true, colors: true, price: true, stock_quantity: true, image_url: true },
    orderBy: { id: 'asc' },
  });

  const byModel = new Map();
  for (const row of rows) {
    const { modelKey, colorKey, memory } = variantKeys(row.name);
    if (!modelKey) continue;
    if (!byModel.has(modelKey)) byModel.set(modelKey, []);
    byModel.get(modelKey).push({
      id: row.id,
      slug: row.slug || String(row.id),
      name: row.name,
      colorKey,
      memory,
      color: variantColor(row),
      price: Number(row.price),
      stock: row.stock_quantity,
      image: row.image_url,
    });
  }

  // головний варіант: у наявності й найдешевший (щоб "від X грн" не обманювало), далі за id
  const rank = (a, b) => Number(b.stock > 0) - Number(a.stock > 0) || a.price - b.price || byIdAsc(a, b);
  const hiddenModelIds = [];
  const hiddenColorIds = [];
  for (const members of byModel.values()) {
    members.sort(rank);
    members.slice(1).forEach((member) => hiddenModelIds.push(member.id));

    const seenColorKeys = new Set();
    for (const member of members) {
      if (seenColorKeys.has(member.colorKey)) hiddenColorIds.push(member.id);
      else seenColorKeys.add(member.colorKey);
    }
  }

  cache = { at: Date.now(), byModel, hiddenModelIds, hiddenColorIds };
  return cache;
}

/** Усі варіанти моделі (разом із самим товаром); порожньо, якщо варіант один. */
export async function productVariants(prisma, product) {
  const { byModel } = await loadVariantGroups(prisma);
  const members = byModel.get(variantKeys(product.name).modelKey) || [];
  if (members.length < 2) return [];
  return [...members].sort(byIdAsc).map(({ id, slug, color, memory, price, stock, image }) => ({ id, slug, color, memory, price, stock, image }));
}
