create table if not exists "stores" (
  "id" text primary key,
  "name" text not null,
  "address" text not null,
  "is_active" boolean not null default true,
  "created_at" timestamptz not null default now(),
  "updated_at" timestamptz not null default now()
);

create table if not exists "store_inventories" (
  "id" bigserial primary key,
  "store_id" text not null references "stores"("id") on delete cascade,
  "product_id" bigint not null references "products"("id") on delete cascade,
  "stock_quantity" integer not null default 0,
  "external_product_id" text,
  "external_updated_at" timestamptz,
  "created_at" timestamptz not null default now(),
  "updated_at" timestamptz not null default now(),
  constraint "store_inventories_store_id_product_id_key" unique ("store_id", "product_id")
);

create index if not exists "idx_stores_is_active" on "stores"("is_active");
create index if not exists "idx_store_inventories_product_id" on "store_inventories"("product_id");
create index if not exists "idx_store_inventories_store_stock" on "store_inventories"("store_id", "stock_quantity");

alter table "orders"
  add column if not exists "exported_to_1c_at" timestamptz,
  add column if not exists "external_1c_id" text;

insert into "stores" ("id", "name", "address")
values
  ('mobi-luks-1', 'Мобі Люкс 1', 'вул. мазепи 6'),
  ('mobi-luks-2', 'Мобі Люкс 2', 'вул. шевченка 41'),
  ('mobi-luks-rynok', 'Мобі Люкс', 'вул. ринкова 6'),
  ('oven-technics', 'Овен Технікс', 'вул. шевченка 81')
on conflict ("id") do update set
  "name" = excluded."name",
  "address" = excluded."address",
  "is_active" = true,
  "updated_at" = now();

insert into "store_inventories" ("store_id", "product_id", "stock_quantity")
select 'mobi-luks-1', "id", greatest("stock_quantity", 0)
from "products"
where "stock_quantity" > 0
on conflict ("store_id", "product_id") do nothing;
