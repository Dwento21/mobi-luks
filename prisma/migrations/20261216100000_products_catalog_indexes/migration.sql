-- Складені індекси для каталогу: фільтр за категорією та ціною серед активних товарів.
CREATE INDEX IF NOT EXISTS "idx_products_active_category" ON "products" ("is_active", "category");
CREATE INDEX IF NOT EXISTS "idx_products_active_price" ON "products" ("is_active", "price");
