-- Відгуки клієнтів про товари. Нові відгуки потрапляють зі статусом pending і з'являються на сайті після схвалення.
create table if not exists "product_reviews" (
  "id" bigserial primary key,
  "product_id" bigint not null references "products"("id") on delete cascade,
  "author_name" text not null,
  "rating" integer not null check ("rating" between 1 and 5),
  "body" text not null,
  "status" text not null default 'pending',
  "created_at" timestamptz not null default now()
);

create index if not exists "idx_product_reviews_product_status" on "product_reviews"("product_id", "status", "created_at");
