ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "telegram_chat_id" TEXT,
  ADD COLUMN IF NOT EXISTS "telegram_message_id" INTEGER;

CREATE INDEX IF NOT EXISTS "idx_orders_telegram_message_id" ON "orders"("telegram_message_id");
