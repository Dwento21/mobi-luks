alter table "products"
  add column if not exists "bas_ref_key" text;

alter table "stores"
  add column if not exists "external_ref_key" text;

create unique index if not exists "products_bas_ref_key_key"
  on "products"("bas_ref_key")
  where "bas_ref_key" is not null;

create unique index if not exists "stores_external_ref_key_key"
  on "stores"("external_ref_key")
  where "external_ref_key" is not null;
