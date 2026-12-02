alter table public.orders
add column if not exists stock_restored_at timestamptz;

alter table public.pending_payments
add column if not exists request_hash text;

create index if not exists idx_pending_payments_request_hash
on public.pending_payments (request_hash);
