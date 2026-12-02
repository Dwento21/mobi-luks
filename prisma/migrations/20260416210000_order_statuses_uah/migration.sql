UPDATE "orders"
SET "status" = CASE
  WHEN LOWER(COALESCE("status", '')) IN ('cancelled', 'canceled', 'скасовано') THEN 'Скасовано'
  WHEN LOWER(COALESCE("status", '')) IN ('issued', 'picked_up', 'completed_pickup', 'видано') THEN 'Видано'
  WHEN LOWER(COALESCE("status", '')) IN ('ready_for_pickup', 'pickup_ready', 'ready', 'готове до видачі') THEN 'Готове до видачі'
  WHEN LOWER(COALESCE("status", '')) IN ('pickup_preparing', 'pickup_processing', 'preparing_pickup', 'готується в магазині') THEN 'Готується в магазині'
  WHEN LOWER(COALESCE("status", '')) IN ('delivered', 'доставлено') THEN 'Доставлено'
  WHEN LOWER(COALESCE("status", '')) IN ('processing', 'processed', 'в обробці', 'оброблено') THEN 'В обробці'
  ELSE 'Очікує'
END;

ALTER TABLE "orders"
ALTER COLUMN "status" SET DEFAULT 'Очікує';

ALTER TABLE "orders"
DROP CONSTRAINT IF EXISTS "orders_status_check";

ALTER TABLE "orders"
ADD CONSTRAINT "orders_status_check"
CHECK ("status" IN ('Очікує', 'В обробці', 'Готується в магазині', 'Готове до видачі', 'Доставлено', 'Видано', 'Скасовано'));
