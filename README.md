# Mobi-Luks (PostgreSQL + Prisma)

This project runs on PostgreSQL with Prisma ORM.

## 1. Prerequisites

- Node.js 20+
- PostgreSQL 14+ (local or remote)

## 2. Environment

Create `.env.local` (or update existing):

```env
DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/mobi_luks
PG_SSL=false
JWT_SECRET=change-this-to-a-long-random-secret
VITE_PAYMENT_API_URL=http://localhost:8787
NOVA_POSHTA_API_KEY=your-nova-poshta-api-key

LIQPAY_PUBLIC_KEY=your-liqpay-public-key
LIQPAY_PRIVATE_KEY=your-liqpay-private-key
LIQPAY_SANDBOX=true
PAYMENT_SERVER_PORT=8787
FRONTEND_URL=http://localhost:3000
```

## 3. Install and prepare DB

```bash
npm install
npm run db:migrate
npm run db:seed
```

## 4. Run locally

One command (frontend + backend together):

```bash
npm start
```

Frontend: `http://localhost:3000`  
Backend API: `http://localhost:8787`

## 5. Data layer notes

- Supabase runtime dependency is removed from app/backend code.
- Runtime data access goes through Prisma Client.
- Prisma schema: `prisma/schema.prisma`.
- Prisma migrations: `prisma/migrations/`.
- Seed script: `prisma/seed.js`.
