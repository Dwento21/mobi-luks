# Довідник архітектури Мобі-Люкс

Додаткова інформація з вихідного CLAUDE.md. Читай лише потрібний розділ; не підключай через автоматичний @-імпорт. Відомості про реалізацію перевіряй у коді перед змінами. Правила безпеки та робочого процесу визначено в кореневому CLAUDE.md.

Інтернет-магазин «Мобі-Люкс» (Городенка): смартфони та аксесуари, каталог і залишки синхронізуються з 1С/BAS. Інтерфейс і тексти користувачу — українською; спілкуватися з власником проєкту слід українською.

## Команди

Перед командами міграцій, seed, імпорту, синхронізації або іншого запису перевір середовище. Наведені нижче команди — довідка, а не обов'язкова послідовність для кожної сесії.

```bash
npm install
npm run db:migrate        # prisma migrate deploy (застосувати міграції)
npm run db:seed           # демо-дані; відмовляється при NODE_ENV=production; адмін лише з ADMIN_EMAIL/ADMIN_PASSWORD
npm start                 # фронтенд (Vite, :3000) + API (Express, :8787) разом (concurrently)
npm run dev               # лише Vite
npm run payment-server    # лише API (node server/payment-server.js)
npm run build             # vite build → dist/
npm run products:import -- <file.xlsx|csv>
```

- **Лінтера, перевірки типів і тестового фреймворку немає** (`npm run lint` — заглушка `echo`). Перевірка змін: `npm run build` + ручний запуск API/ендпоінтів. Файли `scripts/test-*.mjs` — інтеграційні скрипти проти локальної БД, не unit-тести (`node scripts/test-onec-sync.mjs`).
- Після зміни `prisma/schema.prisma`: створити SQL у `prisma/migrations/<timestamp>_<name>/migration.sql`, перевірити міграцію, виконати `npx prisma generate`; `npx prisma migrate deploy` запускай тільки після перевірки цільового середовища. Міграції production — лише за явною згодою власника.
- Скрипти, що читають `.env.local` через dotenv/pg, запускати з кореня репозиторію. Для тимчасових скриптів `dotenv.config({ path: '.env.local', override: true })` може бути потрібним для правильного пріоритету, але перед будь-яким записом у БД перевір, що обрано локальне тестове середовище; не виводь `DATABASE_URL` або секрети. Не використовуй production-БД для тестування.
- Конфіг: `.env.local` (пріоритет) і `.env`; повний перелік змінних — `.env.example`. На проді обов'язково `NODE_ENV=production`; за reverse-proxy — `TRUST_PROXY=1` (інакше rate-limit бачить одну IP); для листів — `SMTP_*`; `ENABLE_DEBUG_RESET=true` лише для локальної розробки без SMTP.
- `npm run dev:all` використовує `npm.cmd` — проєкт розробляється на Windows.

## Архітектура

Фронтенд і бекенд — один репозиторій, дві окремі програми:

- **Клієнт**: React 19 + Vite 6 + Tailwind 4, `react-router-dom`. Алиас `@` = корінь репозиторію (`@/lib/x` → `lib/x`), тому `lib/`, `components/` (shadcn-подібні `components/ui/*`), `hooks/` лежать у корені, а `src/` містить лише `pages/`, `components/` (Layout, роут-гварди) і `App.jsx`. Усі маршрути та їх гварди — у `src/App.jsx` (`ProtectedRoute`, `AdminRoute`); адмінка — `src/pages/admin/`. Бандл не розділений на чанки (один JS ≈1.4 МБ).
- **API**: `server/payment-server.js` — лише точка входу (CORS, порядок парсерів тіла, підключення роутерів). Логіка в `server/routes/*.js` (по роутеру на домен; фабрики `createXRouter({ prisma, ... })` — залежності передаються явно, глобального стану немає) і `server/lib/*` (конфіг, замовлення, залишки, авторизація, rate-limit, LiqPay, Telegram, пошта).
- **Клієнтський доступ до API**: уся комунікація — `lib/storeApi.js` (`apiFetch` + `normalizeProduct`), cookie-сесія з double-submit CSRF (`x-csrf-token`). Корзина/порівняння/обране — `lib/cart.js`, `lib/compare.js`, `lib/favorites.js`.
- **БД**: PostgreSQL + Prisma 7 з драйвером `@prisma/adapter-pg`; схема `prisma/schema.prisma`, міграції `prisma/migrations/`. Є й застарілі `migrations/`, `setup_database.sql`, `seed_data.sql` — не використовуються для розгортання.

### Ключові механізми (потрібно читати кілька файлів)

- **Замовлення і ціни**: сервер не довіряє клієнтським цінам; `server/lib/order-service.js` перераховує кошик з БД (`resolveCartItemsFromDatabase`, `server/lib/cart.js`), застосовує промокод, формує `draft`, а `persistOrderFromDraft` у транзакції списує залишок (`order-stock.js`). Ідемпотентність — через `idempotencyKey` → детермінований `order_number`. Користувач для замовлення береться з сесії (`optionalAuth`), а не з тіла запиту; списки/скасування замовлень — лише за `user_id`.
- **Онлайн-оплата (LiqPay)**: `routes/payments.js` створює `PendingPayment`, замовлення (`Order`) створюється лише з вебхука `routes/liqpay-webhook.js` після перевірки підпису/суми/валюти. Якщо товару вже немає — автоповернення (`refundPendingPaymentWithoutOrder`). Оплата при отриманні йде через `routes/orders.js`.
- **Авторизація**: JWT (HS256, jose) у httpOnly-cookie, `server/lib/security.js` + `auth-guards.js`. Claim `tv` звіряється з `users.token_version` — скидання пароля підвищує версію й анулює всі сесії. Паролі PBKDF2 (async), 8–128 символів. Скидання пароля — токен 256 біт, лист через `server/lib/mailer.js`.
- **Rate-limit**: in-memory (`server/lib/rate-limit.js`), IP = `req.ip`; `X-Forwarded-For` враховується лише за `TRUST_PROXY`.
- **Ліміти тіла запиту** (порядок у `payment-server.js` важливий): 100 КБ за замовчуванням; 25 МБ лише для `/api/admin/products*` та `product-description-images` і `/api/integrations/1c/inventory` — після перевірки прав; 2 МБ для решти `/api/admin`; `/api/1c/exchange` має власні парсери (до 50 МБ) і Basic-авторизацію.
- **Інтеграція з 1С/BAS** (1С доступна лише з віддаленого столу, тому дані «штовхає» агент):
  - `scripts/onec-agent.ps1` читає OData локально і шле сторінки на `/api/1c/exchange/sync?mode=begin|page|commit` → `server/commerceml/odata-sync.js`;
  - `server/commerceml/*` — обмін CommerceML (імпорт каталогу/пропозицій, `parser.js` на `sax`);
  - `server/bas-odata-sync.js` — планувальний прямий OData-синк (`BAS_ODATA_*`), `server/lib/inventory.js` — залишки;
  - `server/config/stores.js` — єдине місце з описом 4 фізичних магазинів та відповідністю складів 1С → магазин (`ONEC_WAREHOUSE_TO_STORE`) і груп номенклатури → категорій. `ensurePhysicalStoresSeeded` при старті оновлює імена магазинів у БД з цього файлу.
  - `docs/PLAN-v1.md` — модель наявності: «є в магазині» / «привеземо з іншого» / «немає»; v1 = лише товари з 1С.
- **Каталог моделей**: `server/variant-groups.js` групує варіанти (колір/пам'ять) в одну картку моделі (`annotateProducts` → `model_name`, `color_count`, `memory_count`, `price_from`); бренд «вживані» (`HIDDEN_BRAND_PATTERN`) приховується з вітрини (`server/commerceml/aggregates.js`).
- **Самовивіз**: `/api/pickup-availability` повертає по кожному магазину `ready`, `availableItems`, `totalItems`; чекаут (`src/pages/Checkout.jsx`) сам обирає магазин, де є ВСІ товари. Доставка — Нова Пошта (проксі `routes/novaposhta.js`) або самовивіз; кур'єр вимкнений, залишки його коду в `Checkout.jsx` мертві.
- **Фото товарів**: файли в `public/uploads/products/` (у `.gitignore` — не потрапляють у git, переносяться на сервер окремо). Конвеєр: `scripts/fetch-official-photos.mjs` → `scripts/trim-photo-margins.mjs` (`scripts/lib/trim-margins.mjs`) → `scripts/link-product-photos.js` (маніфест `data/photos/official.json`); hero-зображення — `scripts/build-hero-art.mjs`. `sharp` на Windows блокує файли, відкриті за шляхом — читайте у Buffer перед перезаписом. Характеристики/описи: `scripts/apply-specs.js`, `data/specs/`.
- **SEO**: мета-теги виставляються на клієнті (`lib/seo.js`), `robots.txt` і `sitemap.xml` генерує API (`routes/system.js`, у dev проксуються Vite; потрібен `SITE_URL`).

## Брендбук і стиль

- Кольори: основний `#FF5722`, акцент/знижки `#FF8C00`, нейтральний `#F2F2F2`, чорний. Шрифти: Montserrat (заголовки, wordmark «МОБІ-ЛЮКС», CTA — `font-heading`) + Inter (текст). Палітра `orange-*` у `src/index.css` перевизначена на бренд; синього в інтерфейсі бути не повинно (залишки `blue-*` — борг).
- Мобільна версія обов'язкова (перевіряти на 375 px): тач-цілі ≥ 44 px, без горизонтального скролу, липка панель купівлі на сторінці товару.

## Підводні камені

- Змішані закінчення рядків (CRLF/LF) у файлах; при автоматичних правках (скрипти, `Edit`) нормалізуйте `\r\n` ↔ `\n`, інакше точний збіг рядка не спрацює. У python/bash heredoc зайве екранування `\b`.
- `SheetJS` (`xlsx`) встановлюється з `cdn.sheetjs.com`; його ESM-збірка не вміє `writeFile/readFile` без `set_fs` — користуйтесь `XLSX.write(..., { type: 'buffer' })` / `XLSX.read(buffer)`.
- Адреси двох магазинів («Мобі Люкс 1/2») у `stores.js` розходяться з Google Maps — власник свідомо залишив як є.
- `payment-server.js` до розбиття був монолітом на ~5000 рядків; у `git log` старі номери рядків не збігаються з поточними.
