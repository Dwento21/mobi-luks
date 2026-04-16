insert into public.products
  (slug, name, description, category, brand, price, old_price, stock_quantity, is_active, rating, reviews_count, image_url, images, badge, specs, features, colors, storage_options)
values
  (
    'samsung-galaxy-s24-ultra',
    'Samsung Galaxy S24 Ultra',
    'Флагманський смартфон з камерою 200 Мп та потужним AI.',
    'smartphones',
    'Samsung',
    1199,
    1299,
    45,
    true,
    4.9,
    128,
    'https://images.unsplash.com/photo-1610945415295-d9bbf067e59c?auto=format&fit=crop&q=80&w=800',
    array[
      'https://images.unsplash.com/photo-1610945415295-d9bbf067e59c?auto=format&fit=crop&q=80&w=1000',
      'https://images.unsplash.com/photo-1662947036664-8840715651c6?auto=format&fit=crop&q=80&w=1000'
    ],
    'Новинка',
    '{"ram":"12GB","storage":"512GB"}'::jsonb,
    array['Snapdragon 8 Gen 3', 'Камера 200 Мп', 'Dynamic AMOLED 2X'],
    array['Титановий чорний', 'Титановий сірий'],
    array['256GB', '512GB', '1TB']
  ),
  (
    'iphone-15-pro',
    'Apple iPhone 15 Pro',
    'Преміальний iPhone з титановим корпусом та потужним процесором.',
    'smartphones',
    'Apple',
    1099,
    null,
    18,
    true,
    4.9,
    210,
    'https://images.unsplash.com/photo-1695048133142-1a20484d2569?auto=format&fit=crop&q=80&w=800',
    array['https://images.unsplash.com/photo-1695048133142-1a20484d2569?auto=format&fit=crop&q=80&w=1000'],
    'Хіт',
    '{"ram":"8GB","storage":"256GB"}'::jsonb,
    array['A17 Pro', 'OLED дисплей', 'USB-C'],
    array['Natural Titanium', 'Blue Titanium'],
    array['128GB', '256GB', '512GB']
  ),
  (
    'anker-65w-charger',
    'Швидкий зарядний пристрій Anker 65W',
    'Універсальний зарядний пристрій для смартфонів, планшетів та ноутбуків.',
    'accessories',
    'Anker',
    45,
    55,
    120,
    true,
    4.8,
    320,
    'https://images.unsplash.com/photo-1583863788434-e58a36330cf0?auto=format&fit=crop&q=80&w=800',
    array['https://images.unsplash.com/photo-1583863788434-e58a36330cf0?auto=format&fit=crop&q=80&w=1000'],
    '-18%',
    '{"power":"65W","ports":"USB-C"}'::jsonb,
    array['PowerIQ 4.0', 'GaN технологія'],
    array[]::text[],
    array[]::text[]
  )
on conflict (slug) do update set
  name = excluded.name,
  description = excluded.description,
  category = excluded.category,
  brand = excluded.brand,
  price = excluded.price,
  old_price = excluded.old_price,
  stock_quantity = excluded.stock_quantity,
  is_active = excluded.is_active,
  rating = excluded.rating,
  reviews_count = excluded.reviews_count,
  image_url = excluded.image_url,
  images = excluded.images,
  badge = excluded.badge,
  specs = excluded.specs,
  features = excluded.features,
  colors = excluded.colors,
  storage_options = excluded.storage_options,
  updated_at = now();

insert into public.orders (order_number, customer_name, customer_email, status, total_amount, items_count)
values
  ('ML-90001', 'Данило Семенюк', 'semeniuk2104@gmail.com', 'Очікує в обробці', 1199.00, 1),
  ('ML-90002', 'Данило Семенюк', 'semeniuk2104@gmail.com', 'Доставлено', 45.00, 1)
on conflict (order_number) do nothing;
