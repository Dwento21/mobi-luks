export const AVAILABILITY_FILTERS = [
  { value: 'in_stock', label: 'Є в наявності' },
  { value: 'out_of_stock', label: 'Немає в наявності' },
  { value: 'expected', label: 'Очікується' },
  { value: 'preorder', label: 'Під замовлення' },
];

export const PRODUCT_FILTER_CONFIG = [
  {
    key: 'brand',
    label: 'Бренд',
    type: 'checkbox',
    searchable: true,
    options: [
      'Apple',
      'Samsung',
      'Xiaomi',
      'Redmi',
      'Poco',
      'Motorola',
      'Nokia',
      'Realme',
      'OnePlus',
      'Oppo',
      'Vivo',
      'Tecno',
      'Infinix',
      'Honor',
      'Huawei',
      'Blackview',
      'Oukitel',
      'Doogee',
      'Cubot',
      'ZTE',
      'Sony',
      'Asus',
      'Google Pixel',
    ],
  },
  { key: 'availability', label: 'Наявність', type: 'checkbox', options: AVAILABILITY_FILTERS },
  {
    key: 'deviceType',
    label: 'Клас / тип пристрою',
    type: 'checkbox',
    options: [
      'Смартфон',
      'Кнопковий телефон',
      'Захищений смартфон',
      'Ігровий смартфон',
      'Камерофон',
      'Флагман',
      'Бюджетний смартфон',
      'Складний смартфон',
    ],
  },
  {
    key: 'series',
    label: 'Серія / лінійка',
    type: 'checkbox',
    searchable: true,
    options: [
      'iPhone',
      'Samsung Galaxy A',
      'Samsung Galaxy S',
      'Samsung Galaxy M',
      'Samsung Galaxy Z',
      'Xiaomi',
      'Redmi',
      'Redmi Note',
      'Poco C',
      'Poco M',
      'Poco X',
      'Poco F',
      'Motorola Moto G',
      'Motorola Edge',
      'Realme C',
      'Realme Note',
      'Tecno Spark',
      'Tecno Camon',
      'Infinix Hot',
      'Infinix Note',
    ],
  },
  { key: 'year', label: 'Модельний рік', type: 'checkbox', options: ['2026', '2025', '2024', '2023 і старіше'] },
  {
    key: 'screenSize',
    label: 'Діагональ екрана',
    type: 'checkbox',
    options: ['до 5"', '5.01"', '5.5"', '5.55"', '6"', '6.01"', '6.49"', '6.5"', '6.99"', '7" і більше'],
  },
  {
    key: 'resolution',
    label: 'Роздільна здатність екрана',
    type: 'checkbox',
    options: ['HD', 'HD+', 'Full HD', 'Full HD+', '2K', 'QHD', 'QHD+', '4K'],
  },
  {
    key: 'displayType',
    label: 'Тип матриці',
    type: 'checkbox',
    options: ['TFT', 'IPS', 'LCD', 'OLED', 'AMOLED', 'Super AMOLED', 'Dynamic AMOLED', 'LTPO AMOLED'],
  },
  {
    key: 'refreshRate',
    label: 'Частота оновлення екрана',
    type: 'checkbox',
    options: ['60 Гц', '90 Гц', '120 Гц', '144 Гц', '165 Гц'],
  },
  {
    key: 'ram',
    label: 'Оперативна пам’ять',
    type: 'checkbox',
    options: ['2 ГБ і менше', '3 ГБ', '4 ГБ', '6 ГБ', '8 ГБ', '12 ГБ', '16 ГБ', '18 ГБ і більше'],
  },
  {
    key: 'storage',
    label: 'Вбудована пам’ять',
    type: 'checkbox',
    options: ['16 ГБ', '32 ГБ', '64 ГБ', '128 ГБ', '256 ГБ', '512 ГБ', '1 ТБ', '2 ТБ'],
  },
  { key: 'memoryCardSupport', label: 'Підтримка карти пам’яті', type: 'radio', options: ['Є', 'Немає'] },
  {
    key: 'memoryCardMax',
    label: 'Максимальний обсяг карти пам’яті',
    type: 'checkbox',
    options: ['до 128 ГБ', 'до 256 ГБ', 'до 512 ГБ', 'до 1 ТБ', 'понад 1 ТБ'],
  },
  {
    key: 'battery',
    label: 'Ємність акумулятора',
    type: 'checkbox',
    options: ['до 2999 мА·год', '3000–3999 мА·год', '4000–4999 мА·год', '5000–5999 мА·год', '6000 мА·год і більше'],
  },
  {
    key: 'charging',
    label: 'Зарядка',
    type: 'checkbox',
    options: ['Швидка зарядка', 'Бездротова зарядка', 'Реверсивна зарядка', 'MagSafe', 'Power Delivery'],
  },
  {
    key: 'chargingPower',
    label: 'Потужність зарядки',
    type: 'checkbox',
    options: ['до 18 Вт', '18–25 Вт', '30–45 Вт', '50–67 Вт', '80–120 Вт', 'понад 120 Вт'],
  },
  {
    key: 'mainCamera',
    label: 'Основна камера',
    type: 'checkbox',
    options: ['до 8 Мп', '9–16 Мп', '20–48 Мп', '50–64 Мп', '100–108 Мп', '200 Мп і більше'],
  },
  {
    key: 'frontCamera',
    label: 'Фронтальна камера',
    type: 'checkbox',
    options: ['до 8 Мп', '9–16 Мп', '20–32 Мп', '40 Мп і більше'],
  },
  { key: 'simCount', label: 'Кількість SIM-карт', type: 'checkbox', options: ['1 SIM', '2 SIM', '3 SIM'] },
  {
    key: 'simType',
    label: 'Тип SIM',
    type: 'checkbox',
    options: ['Nano-SIM', 'Micro-SIM', 'eSIM', 'Nano-SIM + eSIM', 'Dual SIM'],
  },
  { key: 'network', label: 'Стандарти зв’язку', type: 'checkbox', options: ['2G', '3G', '4G LTE', '5G'] },
  {
    key: 'wireless',
    label: 'Бездротові технології',
    type: 'checkbox',
    searchable: true,
    options: ['Wi-Fi', 'Wi-Fi 5', 'Wi-Fi 6', 'Wi-Fi 6E', 'Wi-Fi 7', 'Bluetooth', 'NFC', 'GPS', 'A-GPS', 'GLONASS', 'Galileo', 'Beidou', 'Інфрачервоний порт'],
  },
  { key: 'connector', label: 'Роз’єми', type: 'checkbox', options: ['USB Type-C', 'Lightning', 'Micro-USB', '3.5 мм mini-jack'] },
  {
    key: 'biometrics',
    label: 'Біометрія',
    type: 'checkbox',
    options: ['Сканер відбитка пальця', 'Сканер відбитка в екрані', 'Сканер відбитка збоку', 'Face ID', 'Розпізнавання обличчя'],
  },
  {
    key: 'bodyMaterial',
    label: 'Матеріал корпусу',
    type: 'checkbox',
    options: ['Пластик', 'Метал', 'Скло', 'Алюміній', 'Титан', 'Екошкіра'],
  },
  {
    key: 'color',
    label: 'Колір',
    type: 'checkbox',
    searchable: true,
    options: ['Чорний', 'Білий', 'Сірий', 'Сріблястий', 'Золотий', 'Синій', 'Блакитний', 'Зелений', 'Червоний', 'Рожевий', 'Фіолетовий', 'Жовтий', 'Помаранчевий', 'Коричневий'],
  },
  {
    key: 'package',
    label: 'Комплектація',
    type: 'checkbox',
    options: ['З зарядним пристроєм', 'Без зарядного пристрою', 'З кабелем', 'З чохлом', 'З захисною плівкою'],
  },
  {
    key: 'warranty',
    label: 'Гарантія',
    type: 'checkbox',
    options: ['3 місяці', '6 місяців', '12 місяців', '24 місяці', 'Офіційна гарантія', 'Гарантія продавця'],
  },
  {
    key: 'features',
    label: 'Особливості',
    type: 'checkbox',
    searchable: true,
    options: ['NFC', '5G', 'eSIM', 'Стереодинаміки', 'Ігровий режим', 'Always On Display', 'Швидка зарядка', 'Бездротова зарядка', 'Захист від води', 'Підтримка карти пам’яті', 'FM-радіо', 'Ліхтарик'],
  },
];

export function normalizeFilterOptions(options = []) {
  return options.map((option) => {
    if (typeof option === 'string') return { value: option, label: option };
    return {
      value: String(option.value || option.label || '').trim(),
      label: String(option.label || option.value || '').trim(),
    };
  }).filter((option) => option.value && option.label);
}

export function getFilterOptionLabel(config, value) {
  const normalizedValue = String(value || '').trim();
  const option = normalizeFilterOptions(config?.options || []).find((item) => item.value === normalizedValue);
  return option?.label || normalizedValue;
}
