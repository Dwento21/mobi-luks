/** Назви кольорів з 1С (lavender, awesome navy…) -> українські підписи для UI. */
export function normalizeColorToken(value) {
  return String(value || '')
    .toLowerCase()
    .trim();
}

// Прості назви кольорів з 1С перекладаємо; фірмові ("awesome navy", "Light Green") лишаємо як є
const COLOR_LABELS = {
  black: 'Чорний',
  white: 'Білий',
  wight: 'Білий',
  blue: 'Синій',
  gray: 'Сірий',
  grey: 'Сірий',
  green: 'Зелений',
  red: 'Червоний',
  pink: 'Рожевий',
  purple: 'Фіолетовий',
  violet: 'Фіолетовий',
  gold: 'Золотий',
  silver: 'Сріблястий',
  yellow: 'Жовтий',
  orange: 'Помаранчевий',
  mint: 'М’ятний',
  'mint green': 'М’ятний',
  graphite: 'Графітовий',
  teal: 'Бірюзовий',
  titanium: 'Титановий',
  peach: 'Персиковий',
  lilac: 'Бузковий',
  lavender: 'Лавандовий',
  lime: 'Лаймовий',
  khaki: 'Хакі',
  navy: 'Темно-синій',
  charcoal: 'Графітовий',
  iceblue: 'Блакитний',
  'awesome navy': 'Темно-синій',
  'awesome gray': 'Сірий',
  'awesome charcoal': 'Графітовий',
  'awesome lavender': 'Лавандовий',
  'awesome lilac': 'Бузковий',
  'awesome black': 'Чорний',
  'awesome white': 'Білий',
  'light green': 'Світло-зелений',
  'light pink': 'Світло-рожевий',
  'light blue': 'Світло-блакитний',
  'black-red': 'Чорно-червоний',
  'black-orange': 'Чорно-помаранчевий',
  'black-green': 'Чорно-зелений',
  'black-khaki': 'Чорно-хакі',
};

export function getColorLabel(rawColor) {
  const raw = String(rawColor || '').trim();
  const token = normalizeColorToken(raw).replace(/\s*-\s*/g, '-');
  return COLOR_LABELS[token] || raw;
}
