ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "payment_provider" TEXT,
  ADD COLUMN IF NOT EXISTS "transaction_id" TEXT,
  ADD COLUMN IF NOT EXISTS "payment_status" TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS "paid_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "refunded_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "refund_amount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "refund_status" TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS "refund_reason" TEXT;

CREATE INDEX IF NOT EXISTS "idx_orders_payment_status" ON "orders"("payment_status");
CREATE INDEX IF NOT EXISTS "idx_orders_refund_status" ON "orders"("refund_status");

CREATE TABLE IF NOT EXISTS "pending_payments" (
  "id" BIGSERIAL PRIMARY KEY,
  "order_number" TEXT NOT NULL UNIQUE,
  "user_id" UUID REFERENCES "users"("id") ON DELETE SET NULL,
  "customer_name" TEXT,
  "customer_email" TEXT,
  "customer_phone" TEXT,
  "payment_method" TEXT,
  "payment_method_key" TEXT,
  "delivery_method" TEXT,
  "delivery_method_key" TEXT,
  "shipping_data" JSONB,
  "items_data" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "promo_code" TEXT,
  "subtotal_amount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "discount_amount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "delivery_cost" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "total_amount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "items_count" INTEGER NOT NULL DEFAULT 0,
  "provider" TEXT NOT NULL DEFAULT 'liqpay',
  "transaction_id" TEXT,
  "provider_status" TEXT,
  "payment_status" TEXT NOT NULL DEFAULT 'pending',
  "status" TEXT NOT NULL DEFAULT 'pending',
  "paid_at" TIMESTAMPTZ(6),
  "refunded_at" TIMESTAMPTZ(6),
  "refund_amount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "refund_status" TEXT NOT NULL DEFAULT 'none',
  "refund_reason" TEXT,
  "order_id" BIGINT REFERENCES "orders"("id") ON DELETE SET NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "idx_pending_payments_status" ON "pending_payments"("status");
CREATE INDEX IF NOT EXISTS "idx_pending_payments_payment_status" ON "pending_payments"("payment_status");
CREATE INDEX IF NOT EXISTS "idx_pending_payments_user_id" ON "pending_payments"("user_id");
CREATE INDEX IF NOT EXISTS "idx_pending_payments_order_id" ON "pending_payments"("order_id");

CREATE TABLE IF NOT EXISTS "payment_logs" (
  "id" BIGSERIAL PRIMARY KEY,
  "order_id" BIGINT REFERENCES "orders"("id") ON DELETE CASCADE,
  "pending_payment_id" BIGINT REFERENCES "pending_payments"("id") ON DELETE CASCADE,
  "provider" TEXT,
  "action" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "amount" DECIMAL(12, 2),
  "transaction_id" TEXT,
  "reason" TEXT,
  "message" TEXT,
  "metadata" JSONB,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "idx_payment_logs_order_id" ON "payment_logs"("order_id");
CREATE INDEX IF NOT EXISTS "idx_payment_logs_pending_payment_id" ON "payment_logs"("pending_payment_id");
CREATE INDEX IF NOT EXISTS "idx_payment_logs_provider" ON "payment_logs"("provider");
CREATE INDEX IF NOT EXISTS "idx_payment_logs_status" ON "payment_logs"("status");

ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "orders_status_check";

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_status_check"
  CHECK ("status" IN (
    'Очікує',
    'В обробці',
    'Готується в магазині',
    'Готове до видачі',
    'Доставлено',
    'Видано',
    'Скасовано',
    'Повернення коштів',
    'Кошти повернено',
    'Помилка'
  ));
