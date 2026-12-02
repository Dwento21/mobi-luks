-- Залишки та ціни за пропозиціями 1С (товар + характеристика, напр. IMEI) по магазинах сайту.
-- З цієї таблиці перераховуються store_inventories та products (stock_quantity, price).
create table if not exists "onec_offer_stocks" (
  "offer_ref" text not null,
  "store_id" text not null references "stores"("id") on delete cascade,
  "product_id" bigint not null references "products"("id") on delete cascade,
  "quantity" integer not null default 0,
  "price" numeric(12, 2) not null default 0,
  "updated_at" timestamptz not null default now(),
  constraint "onec_offer_stocks_pkey" primary key ("offer_ref", "store_id")
);

create index if not exists "idx_onec_offer_stocks_product_id" on "onec_offer_stocks"("product_id");
create index if not exists "idx_onec_offer_stocks_updated_at" on "onec_offer_stocks"("updated_at");
