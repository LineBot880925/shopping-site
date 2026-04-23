const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const defaultDataDir = path.join(__dirname, "data");
const configuredDbPath = process.env.DB_PATH;
const dbPath = configuredDbPath
  ? path.resolve(configuredDbPath)
  : path.join(defaultDataDir, "shop.db");
const dbDir = path.dirname(dbPath);

if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const db = new Database(dbPath);
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    price REAL NOT NULL CHECK (price >= 0),
    stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
    image_url TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    shipping_address TEXT NOT NULL,
    total_amount REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    payment_method TEXT NOT NULL DEFAULT 'cod',
    payment_status TEXT NOT NULL DEFAULT 'unpaid',
    payment_ref TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    unit_price REAL NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    line_total REAL NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products(id)
  );
`);

function ensureColumn(tableName, columnName, definition) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all();
  const hasColumn = columns.some((column) => column.name === columnName);
  if (!hasColumn) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

ensureColumn("orders", "user_id", "INTEGER REFERENCES users(id)");
ensureColumn("orders", "status", "TEXT NOT NULL DEFAULT 'pending'");
ensureColumn("orders", "payment_method", "TEXT NOT NULL DEFAULT 'cod'");
ensureColumn("orders", "payment_status", "TEXT NOT NULL DEFAULT 'unpaid'");
ensureColumn("orders", "payment_ref", "TEXT DEFAULT ''");

const productCount = db.prepare("SELECT COUNT(*) AS count FROM products").get().count;
if (productCount === 0) {
  const insert = db.prepare(`
    INSERT INTO products (name, description, price, stock, image_url)
    VALUES (?, ?, ?, ?, ?)
  `);

  const products = [
    [
      "Urban Backpack",
      "Water-resistant daily backpack with 15-inch laptop compartment.",
      1280,
      20,
      "https://images.unsplash.com/photo-1491637639811-60e2756cc1c7?auto=format&fit=crop&w=900&q=80"
    ],
    [
      "Wireless Earbuds",
      "Noise reduction and long battery life with fast charging.",
      2390,
      15,
      "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=900&q=80"
    ],
    [
      "Coffee Mug",
      "Ceramic cup designed for your daily coffee routine.",
      490,
      40,
      "https://images.unsplash.com/photo-1512568400610-62da28bc8a13?auto=format&fit=crop&w=900&q=80"
    ],
    [
      "Mechanical Keyboard",
      "Hot-swappable switches with customizable backlight.",
      3290,
      12,
      "https://images.unsplash.com/photo-1517336714739-489689fd1ca8?auto=format&fit=crop&w=900&q=80"
    ]
  ];

  const insertProducts = db.transaction((items) => {
    for (const item of items) {
      insert.run(...item);
    }
  });
  insertProducts(products);
}

module.exports = db;
