const crypto = require("crypto");
const path = require("path");
const express = require("express");
const session = require("express-session");
const db = require("./db");
const { translate } = require("./i18n");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const APP_BASE_URL = process.env.APP_BASE_URL || `http://localhost:${PORT}`;
const ADMIN_USER = process.env.ADMIN_USER || "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "admin123";
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || "";
const NODE_ENV = process.env.NODE_ENV || "development";
const IS_PROD = NODE_ENV === "production";

let stripeClient;
function getStripeClient() {
  if (!STRIPE_SECRET_KEY) {
    return null;
  }
  if (!stripeClient) {
    const Stripe = require("stripe");
    stripeClient = new Stripe(STRIPE_SECRET_KEY);
  }
  return stripeClient;
}

const ORDER_STATUSES = [
  "pending",
  "pending_payment",
  "paid",
  "processing",
  "shipped",
  "completed",
  "cancelled"
];

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.set("trust proxy", 1);
app.use(express.static(path.join(__dirname, "public")));
app.use(express.urlencoded({ extended: true }));
app.use(
  session({
    secret: process.env.SESSION_SECRET || "shopping-site-secret",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: IS_PROD,
      maxAge: 1000 * 60 * 60 * 24 * 7
    }
  })
);

function getLang(req) {
  return req.session.lang === "zh" ? "zh" : "en";
}

function tForReq(req, key) {
  return translate(getLang(req), key);
}

function formatCurrency(value, lang) {
  return new Intl.NumberFormat(lang === "zh" ? "zh-TW" : "en-US", {
    style: "currency",
    currency: "TWD",
    maximumFractionDigits: 0
  }).format(value);
}

function ensureCart(req) {
  if (!req.session.cart) {
    req.session.cart = [];
  }
}

function setFlash(req, type, message) {
  req.session.flash = { type, message };
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, "sha512").toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  const [salt, originalHash] = String(storedHash || "").split(":");
  if (!salt || !originalHash) {
    return false;
  }
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, "sha512").toString("hex");
  return crypto.timingSafeEqual(Buffer.from(hash, "utf8"), Buffer.from(originalHash, "utf8"));
}

function getCartDetails(req) {
  ensureCart(req);
  if (req.session.cart.length === 0) {
    return { items: [], total: 0 };
  }

  const productIds = req.session.cart.map((item) => item.productId);
  const placeholders = productIds.map(() => "?").join(",");
  const products = db
    .prepare(`SELECT id, name, price, stock, image_url FROM products WHERE id IN (${placeholders})`)
    .all(...productIds);

  const productMap = new Map(products.map((product) => [product.id, product]));
  const items = [];
  let total = 0;

  for (const cartItem of req.session.cart) {
    const product = productMap.get(cartItem.productId);
    if (!product) {
      continue;
    }
    const quantity = Math.min(cartItem.quantity, product.stock);
    if (quantity <= 0) {
      continue;
    }
    const lineTotal = quantity * product.price;
    total += lineTotal;
    items.push({
      productId: product.id,
      name: product.name,
      image_url: product.image_url,
      price: product.price,
      stock: product.stock,
      quantity,
      lineTotal
    });
  }

  req.session.cart = items.map((item) => ({
    productId: item.productId,
    quantity: item.quantity
  }));

  return { items, total };
}

app.use((req, res, next) => {
  ensureCart(req);
  const lang = getLang(req);
  const count = req.session.cart.reduce((sum, item) => sum + item.quantity, 0);
  const currentUser = req.session.userId
    ? db.prepare("SELECT id, name, email FROM users WHERE id = ?").get(req.session.userId)
    : null;

  if (req.session.userId && !currentUser) {
    req.session.userId = null;
  }

  res.locals.lang = lang;
  res.locals.t = (key) => translate(lang, key);
  res.locals.cartCount = count;
  res.locals.currentPath = req.originalUrl || "/";
  res.locals.isAdmin = Boolean(req.session.isAdmin);
  res.locals.currentUser = currentUser || null;
  res.locals.hasStripe = Boolean(STRIPE_SECRET_KEY);
  res.locals.flash = req.session.flash || null;
  res.locals.formatCurrency = (value) => formatCurrency(value, lang);
  delete req.session.flash;
  next();
});

app.get("/lang/:locale", (req, res) => {
  const locale = String(req.params.locale || "en").toLowerCase();
  req.session.lang = locale === "zh" ? "zh" : "en";
  const redirectPath = String(req.query.redirect || "");
  if (redirectPath.startsWith("/")) {
    return res.redirect(redirectPath);
  }
  const referer = req.get("referer");
  if (referer && referer.includes(APP_BASE_URL)) {
    return res.redirect(referer.replace(APP_BASE_URL, ""));
  }
  return res.redirect("/");
});

app.get("/healthz", (_req, res) => {
  res.status(200).json({ ok: true, env: NODE_ENV });
});

function requireAdmin(req, res, next) {
  if (!req.session.isAdmin) {
    setFlash(req, "error", tForReq(req, "flash.adminLoginRequired"));
    return res.redirect("/admin/login");
  }
  next();
}

function requireUser(req, res, next) {
  if (!req.session.userId) {
    req.session.returnTo = req.originalUrl;
    setFlash(req, "error", tForReq(req, "flash.loginRequired"));
    return res.redirect("/auth/login");
  }
  next();
}

app.get("/", (req, res) => {
  const products = db.prepare("SELECT * FROM products ORDER BY id DESC").all();
  res.render("index", { products });
});

app.post("/cart/add", (req, res) => {
  const productId = Number(req.body.productId);
  const quantity = Math.max(1, Number(req.body.quantity || 1));
  const product = db.prepare("SELECT id, stock FROM products WHERE id = ?").get(productId);

  if (!product) {
    setFlash(req, "error", tForReq(req, "flash.productNotFound"));
    return res.redirect("/");
  }
  if (product.stock <= 0) {
    setFlash(req, "error", tForReq(req, "flash.outOfStock"));
    return res.redirect("/");
  }

  ensureCart(req);
  const existing = req.session.cart.find((item) => item.productId === productId);
  if (existing) {
    existing.quantity = Math.min(product.stock, existing.quantity + quantity);
  } else {
    req.session.cart.push({ productId, quantity: Math.min(product.stock, quantity) });
  }

  setFlash(req, "success", tForReq(req, "flash.addedToCart"));
  res.redirect("/");
});

app.get("/cart", (req, res) => {
  const cart = getCartDetails(req);
  res.render("cart", { cart });
});

app.post("/cart/update", (req, res) => {
  const productId = Number(req.body.productId);
  const quantity = Math.max(0, Number(req.body.quantity));
  const index = req.session.cart.findIndex((item) => item.productId === productId);

  if (index === -1) {
    setFlash(req, "error", tForReq(req, "flash.cartItemNotFound"));
    return res.redirect("/cart");
  }

  if (quantity === 0) {
    req.session.cart.splice(index, 1);
  } else {
    const product = db.prepare("SELECT stock FROM products WHERE id = ?").get(productId);
    if (!product) {
      req.session.cart.splice(index, 1);
    } else {
      req.session.cart[index].quantity = Math.min(quantity, product.stock);
    }
  }

  setFlash(req, "success", tForReq(req, "flash.cartUpdated"));
  res.redirect("/cart");
});

app.post("/cart/remove", (req, res) => {
  const productId = Number(req.body.productId);
  req.session.cart = req.session.cart.filter((item) => item.productId !== productId);
  setFlash(req, "success", tForReq(req, "flash.itemRemoved"));
  res.redirect("/cart");
});

app.get("/auth/register", (req, res) => {
  res.render("auth-register");
});

app.post("/auth/register", (req, res) => {
  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");

  if (!name || !email || password.length < 6) {
    setFlash(req, "error", tForReq(req, "flash.registerFieldsInvalid"));
    return res.redirect("/auth/register");
  }

  const exists = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (exists) {
    setFlash(req, "error", tForReq(req, "flash.emailRegistered"));
    return res.redirect("/auth/login");
  }

  const passwordHash = hashPassword(password);
  const result = db
    .prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)")
    .run(name, email, passwordHash);

  req.session.userId = result.lastInsertRowid;
  setFlash(req, "success", tForReq(req, "flash.registerSuccess"));
  res.redirect("/");
});

app.get("/auth/login", (req, res) => {
  res.render("auth-login");
});

app.post("/auth/login", (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");

  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
  if (!user || !verifyPassword(password, user.password_hash)) {
    setFlash(req, "error", tForReq(req, "flash.invalidCredentials"));
    return res.redirect("/auth/login");
  }

  req.session.userId = user.id;
  setFlash(req, "success", tForReq(req, "flash.loginSuccess"));
  const returnTo = req.session.returnTo;
  req.session.returnTo = null;
  res.redirect(returnTo || "/");
});

app.post("/auth/logout", (req, res) => {
  req.session.userId = null;
  setFlash(req, "success", tForReq(req, "flash.loggedOut"));
  res.redirect("/");
});

app.get("/account/orders", requireUser, (req, res) => {
  const orders = db
    .prepare("SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC")
    .all(req.session.userId);
  res.render("account-orders", { orders });
});

app.get("/checkout", requireUser, (req, res) => {
  const cart = getCartDetails(req);
  if (cart.items.length === 0) {
    setFlash(req, "error", tForReq(req, "flash.cartEmpty"));
    return res.redirect("/");
  }
  const user = db.prepare("SELECT name, email FROM users WHERE id = ?").get(req.session.userId);
  res.render("checkout", { cart, user });
});

app.post("/checkout", requireUser, async (req, res) => {
  const cart = getCartDetails(req);
  if (cart.items.length === 0) {
    setFlash(req, "error", tForReq(req, "flash.cartEmpty"));
    return res.redirect("/");
  }

  const customerName = String(req.body.customerName || "").trim();
  const customerEmail = String(req.body.customerEmail || "").trim().toLowerCase();
  const shippingAddress = String(req.body.shippingAddress || "").trim();
  const paymentMethod = String(req.body.paymentMethod || "cod");

  if (!customerName || !customerEmail || !shippingAddress) {
    setFlash(req, "error", tForReq(req, "flash.shippingIncomplete"));
    return res.redirect("/checkout");
  }
  if (!["cod", "stripe"].includes(paymentMethod)) {
    setFlash(req, "error", tForReq(req, "flash.unsupportedPayment"));
    return res.redirect("/checkout");
  }
  if (paymentMethod === "stripe" && !getStripeClient()) {
    setFlash(req, "error", tForReq(req, "flash.stripeNotConfigured"));
    return res.redirect("/checkout");
  }

  const createOrder = db.transaction(() => {
    for (const item of cart.items) {
      const latest = db.prepare("SELECT stock FROM products WHERE id = ?").get(item.productId);
      if (!latest || latest.stock < item.quantity) {
        throw new Error(`${tForReq(req, "flash.insufficientStockFor")} ${item.name}`);
      }
    }

    const initialStatus = paymentMethod === "stripe" ? "pending_payment" : "processing";
    const initialPaymentStatus = paymentMethod === "stripe" ? "unpaid" : "pending";
    const orderResult = db
      .prepare(
        `
        INSERT INTO orders (
          user_id, customer_name, customer_email, shipping_address,
          total_amount, status, payment_method, payment_status
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
      .run(
        req.session.userId,
        customerName,
        customerEmail,
        shippingAddress,
        cart.total,
        initialStatus,
        paymentMethod,
        initialPaymentStatus
      );

    const orderId = Number(orderResult.lastInsertRowid);
    const insertItemStmt = db.prepare(`
      INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity, line_total)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const deductStockStmt = db.prepare("UPDATE products SET stock = stock - ? WHERE id = ?");

    for (const item of cart.items) {
      insertItemStmt.run(orderId, item.productId, item.name, item.price, item.quantity, item.lineTotal);
      if (paymentMethod === "cod") {
        deductStockStmt.run(item.quantity, item.productId);
      }
    }

    return orderId;
  });

  try {
    const orderId = createOrder();
    if (paymentMethod === "cod") {
      req.session.cart = [];
      return res.redirect(`/order/${orderId}/success`);
    }

    const stripe = getStripeClient();
    const checkoutSession = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      success_url: `${APP_BASE_URL}/payment/stripe/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${APP_BASE_URL}/payment/stripe/cancel?order_id=${orderId}`,
      customer_email: customerEmail,
      metadata: { orderId: String(orderId), userId: String(req.session.userId) },
      line_items: cart.items.map((item) => ({
        quantity: item.quantity,
        price_data: {
          currency: "twd",
          product_data: { name: item.name },
          unit_amount: Math.round(item.price)
        }
      }))
    });

    db.prepare("UPDATE orders SET payment_ref = ? WHERE id = ?").run(checkoutSession.id, orderId);
    return res.redirect(checkoutSession.url);
  } catch (error) {
    setFlash(req, "error", error.message || tForReq(req, "flash.checkoutFailed"));
    return res.redirect("/checkout");
  }
});

app.get("/payment/stripe/success", requireUser, async (req, res) => {
  const sessionId = String(req.query.session_id || "");
  if (!sessionId) {
    setFlash(req, "error", tForReq(req, "flash.missingStripeSession"));
    return res.redirect("/account/orders");
  }

  try {
    const stripe = getStripeClient();
    if (!stripe) {
      setFlash(req, "error", tForReq(req, "flash.stripeNotConfigured"));
      return res.redirect("/checkout");
    }

    const sessionData = await stripe.checkout.sessions.retrieve(sessionId);
    const orderId = Number(sessionData.metadata?.orderId || 0);
    const userId = Number(sessionData.metadata?.userId || 0);
    if (!orderId || userId !== Number(req.session.userId)) {
      setFlash(req, "error", tForReq(req, "flash.paymentVerifyFailed"));
      return res.redirect("/account/orders");
    }

    const finalize = db.transaction(() => {
      const order = db
        .prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?")
        .get(orderId, req.session.userId);
      if (!order) {
        throw new Error(tForReq(req, "flash.orderNotFound"));
      }
      if (order.payment_status === "paid") {
        return order.id;
      }
      if (sessionData.payment_status !== "paid") {
        throw new Error(tForReq(req, "flash.paymentNotCompleted"));
      }

      const orderItems = db.prepare("SELECT * FROM order_items WHERE order_id = ?").all(orderId);
      const deductStockStmt = db.prepare("UPDATE products SET stock = stock - ? WHERE id = ?");

      for (const item of orderItems) {
        const stockRow = db.prepare("SELECT stock FROM products WHERE id = ?").get(item.product_id);
        if (!stockRow || stockRow.stock < item.quantity) {
          throw new Error(`${tForReq(req, "flash.insufficientStockFor")} ${item.product_name}`);
        }
      }
      for (const item of orderItems) {
        deductStockStmt.run(item.quantity, item.product_id);
      }

      db.prepare(
        "UPDATE orders SET payment_status = 'paid', status = 'processing', payment_ref = ? WHERE id = ?"
      ).run(sessionId, orderId);

      return orderId;
    });

    const paidOrderId = finalize();
    req.session.cart = [];
    return res.redirect(`/order/${paidOrderId}/success`);
  } catch (error) {
    setFlash(req, "error", error.message || tForReq(req, "flash.paymentConfirmFailed"));
    return res.redirect("/account/orders");
  }
});

app.get("/payment/stripe/cancel", requireUser, (req, res) => {
  const orderId = Number(req.query.order_id || 0);
  if (orderId) {
    db.prepare("UPDATE orders SET status = 'pending_payment' WHERE id = ? AND user_id = ?").run(
      orderId,
      req.session.userId
    );
  }
  setFlash(req, "error", tForReq(req, "flash.paymentCancelled"));
  res.redirect("/checkout");
});

app.get("/order/:id/success", requireUser, (req, res) => {
  const orderId = Number(req.params.id);
  const order = db
    .prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?")
    .get(orderId, req.session.userId);
  if (!order) {
    return res.status(404).send(tForReq(req, "flash.orderNotFound"));
  }
  const items = db.prepare("SELECT * FROM order_items WHERE order_id = ?").all(orderId);
  res.render("order-success", { order, items });
});

app.get("/admin/login", (req, res) => {
  res.render("admin-login");
});

app.post("/admin/login", (req, res) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "").trim();

  if (username === ADMIN_USER && password === ADMIN_PASSWORD) {
    req.session.isAdmin = true;
    setFlash(req, "success", tForReq(req, "flash.adminLoginSuccess"));
    return res.redirect("/admin/products");
  }
  setFlash(req, "error", tForReq(req, "flash.invalidAdminCredentials"));
  res.redirect("/admin/login");
});

app.post("/admin/logout", (req, res) => {
  req.session.isAdmin = false;
  setFlash(req, "success", tForReq(req, "flash.adminLoggedOut"));
  res.redirect("/");
});

app.get("/admin/products", requireAdmin, (req, res) => {
  const products = db.prepare("SELECT * FROM products ORDER BY id DESC").all();
  const orderCount = db.prepare("SELECT COUNT(*) AS count FROM orders").get().count;
  res.render("admin-products", { products, orderCount });
});

app.get("/admin/products/new", requireAdmin, (req, res) => {
  res.render("admin-product-form", { mode: "create", product: null });
});

app.post("/admin/products", requireAdmin, (req, res) => {
  const payload = normalizeProductPayload(req.body);
  if (payload.error) {
    setFlash(req, "error", tForReq(req, payload.error));
    return res.redirect("/admin/products/new");
  }

  db.prepare(
    "INSERT INTO products (name, description, price, stock, image_url) VALUES (?, ?, ?, ?, ?)"
  ).run(payload.name, payload.description, payload.price, payload.stock, payload.imageUrl);

  setFlash(req, "success", tForReq(req, "flash.productCreated"));
  res.redirect("/admin/products");
});

app.get("/admin/products/:id/edit", requireAdmin, (req, res) => {
  const product = db.prepare("SELECT * FROM products WHERE id = ?").get(Number(req.params.id));
  if (!product) {
    setFlash(req, "error", tForReq(req, "flash.productNotFound"));
    return res.redirect("/admin/products");
  }
  res.render("admin-product-form", { mode: "edit", product });
});

app.post("/admin/products/:id", requireAdmin, (req, res) => {
  const productId = Number(req.params.id);
  const existing = db.prepare("SELECT id FROM products WHERE id = ?").get(productId);
  if (!existing) {
    setFlash(req, "error", tForReq(req, "flash.productNotFound"));
    return res.redirect("/admin/products");
  }

  const payload = normalizeProductPayload(req.body);
  if (payload.error) {
    setFlash(req, "error", tForReq(req, payload.error));
    return res.redirect(`/admin/products/${productId}/edit`);
  }

  db.prepare(
    "UPDATE products SET name = ?, description = ?, price = ?, stock = ?, image_url = ? WHERE id = ?"
  ).run(payload.name, payload.description, payload.price, payload.stock, payload.imageUrl, productId);

  setFlash(req, "success", tForReq(req, "flash.productUpdated"));
  res.redirect("/admin/products");
});

app.post("/admin/products/:id/delete", requireAdmin, (req, res) => {
  const productId = Number(req.params.id);
  try {
    db.prepare("DELETE FROM products WHERE id = ?").run(productId);
    setFlash(req, "success", tForReq(req, "flash.productDeleted"));
  } catch (error) {
    setFlash(req, "error", tForReq(req, "flash.productDeleteBlocked"));
  }
  res.redirect("/admin/products");
});

app.get("/admin/orders", requireAdmin, (req, res) => {
  const orders = db.prepare("SELECT * FROM orders ORDER BY id DESC").all();
  res.render("admin-orders", { orders, statuses: ORDER_STATUSES });
});

app.post("/admin/orders/:id/status", requireAdmin, (req, res) => {
  const orderId = Number(req.params.id);
  const status = String(req.body.status || "").trim();
  if (!ORDER_STATUSES.includes(status)) {
    setFlash(req, "error", tForReq(req, "flash.invalidOrderStatus"));
    return res.redirect("/admin/orders");
  }
  db.prepare("UPDATE orders SET status = ? WHERE id = ?").run(status, orderId);
  setFlash(req, "success", tForReq(req, "flash.orderStatusUpdated"));
  res.redirect("/admin/orders");
});

function normalizeProductPayload(body) {
  const name = String(body.name || "").trim();
  const description = String(body.description || "").trim();
  const imageUrl = String(body.image_url || "").trim();
  const price = Number(body.price);
  const stock = Number(body.stock);

  if (!name) {
    return { error: "validation.productNameRequired" };
  }
  if (!Number.isFinite(price) || price < 0) {
    return { error: "validation.priceInvalid" };
  }
  if (!Number.isInteger(stock) || stock < 0) {
    return { error: "validation.stockInvalid" };
  }
  return { name, description, imageUrl, price, stock };
}

app.listen(PORT, () => {
  console.log(`Shopping site running at ${APP_BASE_URL}`);
  console.log(`Admin login: ${ADMIN_USER} / ${ADMIN_PASSWORD}`);
  console.log(`Stripe enabled: ${Boolean(STRIPE_SECRET_KEY)}`);
});
