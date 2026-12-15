import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';

dotenv.config({ path: '.env.local' });
dotenv.config();

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: false } : false,
});
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });
const CURRENCY = 'UAH';

// Seed створює демо-товари та демо-замовлення — на бойовій БД йому робити нічого.
if (process.env.NODE_ENV === 'production' && process.env.SEED_ALLOW_PRODUCTION !== 'true') {
  console.error('[db:seed] Відмова: NODE_ENV=production. Демо-дані не потрібні на бойовому сервері (SEED_ALLOW_PRODUCTION=true — на власний ризик).');
  process.exit(1);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const iterations = 120000;
  const hash = crypto.pbkdf2Sync(password, salt, iterations, 64, 'sha512').toString('hex');
  return `pbkdf2$${iterations}$${salt}$${hash}`;
}

async function seedAdminUser() {
  // Облікові дані адміна задаються лише через env — вшитих у код паролів немає
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD || '');
  if (!email || !password) {
    console.warn('[db:seed] ADMIN_EMAIL / ADMIN_PASSWORD не задано — адміна не створено.');
    return;
  }
  if (password.length < 12) {
    throw new Error('ADMIN_PASSWORD має містити щонайменше 12 символів');
  }

  const user = await prisma.user.upsert({
    where: { email },
    update: {
      is_admin: true,
    },
    create: {
      id: crypto.randomUUID(),
      email,
      password_hash: hashPassword(password),
      is_admin: true,
    },
  });

  await prisma.profile.upsert({
    where: { user_id: user.id },
    update: {
      first_name: 'Admin',
      last_name: 'Mobi-Luks',
      phone: '+380000000000',
    },
    create: {
      user_id: user.id,
      first_name: 'Admin',
      last_name: 'Mobi-Luks',
      phone: '+380000000000',
    },
  });
}

async function seedProducts() {
  // Prices in seed data are stored in Ukrainian hryvnia (UAH).
  const products = [
    {
      slug: 'samsung-galaxy-s24-ultra',
      name: 'Samsung Galaxy S24 Ultra',
      description: 'Flagship smartphone with 200MP camera and fast performance.',
      category: 'smartphones',
      brand: 'Samsung',
      price: 1199,
      old_price: 1299,
      stock_quantity: 45,
      is_active: true,
      rating: 4.9,
      reviews_count: 128,
      image_url: 'https://images.unsplash.com/photo-1610945415295-d9bbf067e59c?auto=format&fit=crop&q=80&w=800',
      images: [
        'https://images.unsplash.com/photo-1610945415295-d9bbf067e59c?auto=format&fit=crop&q=80&w=1000',
        'https://images.unsplash.com/photo-1662947036664-8840715651c6?auto=format&fit=crop&q=80&w=1000',
      ],
      badge: 'New',
      specs: { ram: '12GB', storage: '512GB' },
      features: ['Snapdragon 8 Gen 3', '200MP camera', 'Dynamic AMOLED 2X'],
      colors: ['Titanium Black', 'Titanium Gray'],
      storage_options: ['256GB', '512GB', '1TB'],
    },
    {
      slug: 'iphone-15-pro',
      name: 'Apple iPhone 15 Pro',
      description: 'Premium iPhone with titanium case and top-tier performance.',
      category: 'smartphones',
      brand: 'Apple',
      price: 1099,
      old_price: null,
      stock_quantity: 18,
      is_active: true,
      rating: 4.9,
      reviews_count: 210,
      image_url: 'https://images.unsplash.com/photo-1695048133142-1a20484d2569?auto=format&fit=crop&q=80&w=800',
      images: ['https://images.unsplash.com/photo-1695048133142-1a20484d2569?auto=format&fit=crop&q=80&w=1000'],
      badge: 'Hit',
      specs: { ram: '8GB', storage: '256GB' },
      features: ['A17 Pro', 'OLED display', 'USB-C'],
      colors: ['Natural Titanium', 'Blue Titanium'],
      storage_options: ['128GB', '256GB', '512GB'],
    },
    {
      slug: 'anker-65w-charger',
      name: 'Anker 65W Fast Charger',
      description: 'Compact universal charger for smartphones, tablets and laptops.',
      category: 'accessories',
      brand: 'Anker',
      price: 45,
      old_price: 55,
      stock_quantity: 120,
      is_active: true,
      rating: 4.8,
      reviews_count: 320,
      image_url: 'https://images.unsplash.com/photo-1583863788434-e58a36330cf0?auto=format&fit=crop&q=80&w=800',
      images: ['https://images.unsplash.com/photo-1583863788434-e58a36330cf0?auto=format&fit=crop&q=80&w=1000'],
      badge: '-18%',
      specs: { power: '65W', ports: 'USB-C' },
      features: ['PowerIQ 4.0', 'GaN technology'],
      colors: [],
      storage_options: [],
    },
  ];

  for (const product of products) {
    await prisma.product.upsert({
      where: { slug: product.slug },
      update: product,
      create: product,
    });
  }
}

async function seedOrders() {
  const iphone = await prisma.product.findUnique({
    where: { slug: 'iphone-15-pro' },
    select: { id: true, name: true, image_url: true, price: true },
  });

  const charger = await prisma.product.findUnique({
    where: { slug: 'anker-65w-charger' },
    select: { id: true, name: true, image_url: true, price: true },
  });

  const templates = [
    {
      order_number: 'ML-90001',
      customer_name: 'Demo Customer',
      customer_email: 'demo.customer@example.com',
      status: 'В обробці',
      total_amount: 1199,
      items: iphone
        ? [
            {
              product_id: iphone.id,
              quantity: 1,
              price: iphone.price,
              product_name: iphone.name,
              product_image: iphone.image_url,
            },
          ]
        : [],
    },
    {
      order_number: 'ML-90002',
      customer_name: 'Demo Customer',
      customer_email: 'demo.customer@example.com',
      status: 'Доставлено',
      total_amount: 45,
      items: charger
        ? [
            {
              product_id: charger.id,
              quantity: 1,
              price: charger.price,
              product_name: charger.name,
              product_image: charger.image_url,
            },
          ]
        : [],
    },
  ];

  for (const orderTemplate of templates) {
    const existing = await prisma.order.findUnique({
      where: { order_number: orderTemplate.order_number },
      select: { id: true },
    });

    if (existing) continue;

    await prisma.order.create({
      data: {
        order_number: orderTemplate.order_number,
        customer_name: orderTemplate.customer_name,
        customer_email: orderTemplate.customer_email,
        status: orderTemplate.status,
        total_amount: orderTemplate.total_amount,
        items_count: orderTemplate.items.length,
        items: {
          create: orderTemplate.items,
        },
      },
    });
  }
}

async function main() {
  console.log(`[db:seed] Currency: ${CURRENCY}`);
  await seedAdminUser();
  await seedProducts();
  await seedOrders();
  console.log('[db:seed] Prisma seed completed.');
}

main()
  .catch((error) => {
    console.error('[db:seed] Failed:', error?.message || error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
