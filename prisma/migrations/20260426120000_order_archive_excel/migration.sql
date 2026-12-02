ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "archived_at" TIMESTAMPTZ(6);

CREATE INDEX IF NOT EXISTS "idx_orders_archived_at" ON "orders"("archived_at");
