CREATE TABLE "favorites" (
  "id" BIGSERIAL NOT NULL,
  "user_id" UUID NOT NULL,
  "product_id" BIGINT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "favorites_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "favorites_user_id_product_id_key" ON "favorites"("user_id", "product_id");
CREATE INDEX "idx_favorites_user_id" ON "favorites"("user_id");
CREATE INDEX "idx_favorites_product_id" ON "favorites"("product_id");

ALTER TABLE "favorites"
ADD CONSTRAINT "favorites_user_id_fkey"
FOREIGN KEY ("user_id") REFERENCES "users"("id")
ON DELETE CASCADE
ON UPDATE NO ACTION;

ALTER TABLE "favorites"
ADD CONSTRAINT "favorites_product_id_fkey"
FOREIGN KEY ("product_id") REFERENCES "products"("id")
ON DELETE CASCADE
ON UPDATE NO ACTION;
