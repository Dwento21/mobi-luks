UPDATE "orders"
SET "status" = CASE
  WHEN "status" = 'Доставлено' THEN 'Доставлено'
  WHEN LOWER(COALESCE("status", '')) = 'delivered' THEN 'Доставлено'
  ELSE 'Очікує в обробці'
END;

ALTER TABLE "orders"
ALTER COLUMN "status" SET DEFAULT 'Очікує в обробці';

ALTER TABLE "orders"
DROP CONSTRAINT IF EXISTS "orders_status_check";

ALTER TABLE "orders"
ADD CONSTRAINT "orders_status_check"
CHECK ("status" IN ('Очікує в обробці', 'Доставлено'));
