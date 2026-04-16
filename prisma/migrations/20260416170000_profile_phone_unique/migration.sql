-- Normalize blank phone values before uniqueness is enforced.
update "public"."profiles"
set "phone" = null
where "phone" is not null and btrim("phone") = '';

-- Enforce unique phone numbers for users.
create unique index if not exists "profiles_phone_key"
on "public"."profiles"("phone");
