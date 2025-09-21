// Node script to create users, orders, and items tables and insert sample data.
// Usage: node scripts/setup_db.js

const { Client } = require('pg');
const fs = require('fs');
const path = require('path');

// Load .env manually (very small dependency-free loader)
function loadEnv(envPath) {
  try {
    const txt = fs.readFileSync(envPath, 'utf8');
    const m = txt.match(/POSTGRE_URI=(.*)/);
    let raw = m ? m[1].trim() : '';
    // remove leading psql command if present
    raw = raw.replace(/^psql\s+/, '');
    // strip wrapping single or double quotes
    raw = raw.replace(/^'+|'+$/g, '').replace(/^"+|"+$/g, '');
    // try to extract a postgresql:// or postgres:// URL from the value
    const urlMatch = raw.match(/(postgres(?:ql)?:\/\/[^\s'"\)]+)/i);
    if (urlMatch) return urlMatch[1];
    if (raw) return raw;
  } catch (e) {
    // ignore
  }
  return process.env.POSTGRE_URI || process.env.POSTGRES_URI || process.env.DATABASE_URL;
}

const envPath = path.resolve(__dirname, '..', '.env');
const connectionString = loadEnv(envPath);

if (!connectionString) {
  console.error('No POSTGRE_URI found in .env or environment. Please set it and retry.');
  process.exit(1);
}

// For safety, parse connection string to mask password when logging
try {
  const cs = new URL(connectionString);
  const masked = `${cs.protocol}//${cs.username}:****@${cs.host}${cs.pathname}${cs.search}`;
  console.log('Using DB URL (masked):', masked);
} catch (e) {
  // ignore
}

const client = new Client({ connectionString });

async function setup() {
  await client.connect();
  console.log('Connected to DB');

  // Create extensions and tables
  await client.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      total_cents INTEGER NOT NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS items (
      id SERIAL PRIMARY KEY,
      order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      price_cents INTEGER NOT NULL
    );
  `);

  console.log('Tables ensured');

  // Check how many users exist
  const res = await client.query('SELECT count(*)::int AS cnt FROM users');
  let userCount = res.rows[0].cnt;
  console.log('Existing users:', userCount);

  const targetUsers = 100;
  const usersToCreate = Math.max(0, targetUsers - userCount);

  if (usersToCreate > 0) {
    console.log(`Inserting ${usersToCreate} users...`);
    for (let i = 0; i < usersToCreate; i++) {
      const idx = userCount + i + 1;
      const name = `User ${idx}`;
      const email = `user${idx}@example.com`;
      await client.query('INSERT INTO users(name, email) VALUES($1, $2) ON CONFLICT (email) DO NOTHING', [name, email]);
    }
  }

  // For each user, ensure they have at least 1 order and each order 1-3 items
  const usersRes = await client.query('SELECT id FROM users ORDER BY id');
  let totalOrders = 0;
  let totalItems = 0;

  for (const row of usersRes.rows) {
    const userId = row.id;
    // check orders for user
    const or = await client.query('SELECT count(*)::int AS cnt FROM orders WHERE user_id = $1', [userId]);
    let ordersCount = or.rows[0].cnt;
    if (ordersCount === 0) {
      // create 1-2 orders
      const numOrders = Math.random() < 0.3 ? 2 : 1;
      for (let o = 0; o < numOrders; o++) {
        const totalCents = Math.floor(Math.random() * 20000) + 500; // $5.00 - $205.00
        const insertOrder = await client.query('INSERT INTO orders(user_id, total_cents) VALUES($1, $2) RETURNING id', [userId, totalCents]);
        const orderId = insertOrder.rows[0].id;
        ordersCount++;
        totalOrders++;

        // create 1-4 items for each order
        const itemCount = Math.floor(Math.random() * 4) + 1;
        for (let it = 0; it < itemCount; it++) {
          const itemName = `Item ${Math.floor(Math.random() * 1000)}`;
          const quantity = Math.floor(Math.random() * 5) + 1;
          const priceCents = Math.floor(Math.random() * 2000) + 100; // $1.00 - $21.00
          await client.query('INSERT INTO items(order_id, name, quantity, price_cents) VALUES($1, $2, $3, $4)', [orderId, itemName, quantity, priceCents]);
          totalItems++;
        }
      }
    } else {
      // count existing items for this user's orders
      const ords = await client.query('SELECT id FROM orders WHERE user_id = $1', [userId]);
      for (const o of ords.rows) {
        const itc = await client.query('SELECT count(*)::int AS cnt FROM items WHERE order_id = $1', [o.id]);
        if (itc.rows[0].cnt === 0) {
          // add one item
          await client.query('INSERT INTO items(order_id, name, quantity, price_cents) VALUES($1, $2, $3, $4)', [o.id, 'Default Item', 1, 100]);
          totalItems++;
        }
      }
    }
  }

  // Final counts
  const finalUsers = await client.query('SELECT count(*)::int AS cnt FROM users');
  const finalOrders = await client.query('SELECT count(*)::int AS cnt FROM orders');
  const finalItems = await client.query('SELECT count(*)::int AS cnt FROM items');

  console.log('Final counts -> users:', finalUsers.rows[0].cnt, 'orders:', finalOrders.rows[0].cnt, 'items:', finalItems.rows[0].cnt);

  await client.end();
  console.log('Done.');
}

setup().catch(err => {
  console.error('Error during setup:', err.message || err);
  client.end().catch(()=>{});
  process.exit(1);
});
