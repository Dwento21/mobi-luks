/**
 * Пошук по каталогу: розбиття запиту на слова, українські/російські написання брендів -> латиниця.
 * Кожне слово має знайтися в назві, бренді або категорії (І між словами, АБО між варіантами написання).
 */

// Написання, які покупці вводять кирилицею, -> як товар названий у каталозі
const SYNONYMS = {
  самсунг: ['samsung'], самсунгу: ['samsung'], галакси: ['galaxy'], гелексі: ['galaxy'],
  айфон: ['iphone'], айфони: ['iphone'], епл: ['apple'],
  сяомі: ['xiaomi'], ксіомі: ['xiaomi'], ксяомі: ['xiaomi'], редмі: ['redmi'], редми: ['redmi'], поко: ['poco'],
  хуавей: ['huawei'], хонор: ['honor'], реалмі: ['realme'], реалми: ['realme'],
  оппо: ['oppo'], віво: ['vivo'], нокіа: ['nokia'], нокия: ['nokia'], моторола: ['motorola'], мото: ['moto'],
  техно: ['tecno'], інфінікс: ['infinix'], інфиникс: ['infinix'], зте: ['zte'], ванплас: ['oneplus'], ванплюс: ['oneplus'],
  пікслі: ['pixel'], піксель: ['pixel'], гугл: ['google'],
  смартфон: ['смартфон', 'smartphone'], телефон: ['телефон', 'phone'], навушники: ['навушник', 'headphone', 'earbuds'],
  чохол: ['чохол', 'case'], зарядка: ['зарядн', 'charger'], кабель: ['кабел', 'cable'], скло: ['скло', 'glass'],
};

const MAX_TOKENS = 6;

/** Слова запиту (до MAX_TOKENS), без службових символів LIKE. */
export function tokenizeSearch(search) {
  return String(search || '')
    .toLowerCase()
    .replace(/[%_\\]/g, ' ')
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean)
    .slice(0, MAX_TOKENS);
}

/** Варіанти написання одного слова: саме слово + синоніми. */
export function expandToken(token) {
  const variants = new Set([token]);
  (SYNONYMS[token] || []).forEach((variant) => variants.add(variant));
  return [...variants];
}

/** Prisma-умова для пошуку: кожне слово шукається в name/brand/category. */
export function buildSearchWhere(search) {
  const tokens = tokenizeSearch(search);
  if (!tokens.length) return null;
  return {
    AND: tokens.map((token) => ({
      OR: expandToken(token).flatMap((variant) => [
        { name: { contains: variant, mode: 'insensitive' } },
        { brand: { contains: variant, mode: 'insensitive' } },
        { category: { contains: variant, mode: 'insensitive' } },
      ]),
    })),
  };
}
