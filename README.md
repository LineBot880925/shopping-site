# Shopping Site (Express + SQLite + Stripe)

A complete shopping website demo including:

- Product listing page
- Cart (add/update/remove)
- Member register/login/logout
- Member "My Orders" page
- Checkout flow
  - Cash on delivery (COD)
  - Stripe card payment (Checkout Session)
- Admin order status management
- Admin product CRUD
- Bilingual UI switch (Chinese/English)
- Built-in visual design panel (customize colors, radius, depth, font scale)

## Run

```bash
npm install
npm start
```

Default URL: `http://localhost:3000`

## Deploy to Render (public URL)

This project is now deployment-ready with `render.yaml`.

1. Push this folder to a GitHub repository.
2. In Render, create a new Blueprint service from that repository.
3. Render will read `render.yaml` and create:
   - Web service (`orange-shop`)
   - Persistent disk mounted at `/var/data`
   - Health check endpoint at `/healthz`
4. Set env vars in Render dashboard:
   - `APP_BASE_URL` (your Render URL, for example `https://orange-shop.onrender.com`)
   - `ADMIN_USER`
   - `ADMIN_PASSWORD`
   - `STRIPE_SECRET_KEY` (optional, if you need card payment)
5. Deploy and open the generated Render URL.

Notes:
- Database persists via `DB_PATH=/var/data/shop.db`.
- Session cookies are production-safe when `NODE_ENV=production`.

## Admin credentials

- Username: `admin`
- Password: `admin123`

Override with environment variables:

- `ADMIN_USER`
- `ADMIN_PASSWORD`
- `SESSION_SECRET`
- `PORT`
- `APP_BASE_URL` (default: `http://localhost:3000`)

## Stripe setup

To enable Stripe card payments, set:

- `STRIPE_SECRET_KEY`

Payment flow:

1. User selects Stripe on checkout
2. System creates an order with `pending_payment`
3. User is redirected to Stripe hosted checkout
4. On success, system confirms payment and updates:
   - `payment_status = paid`
   - `status = processing`
   - deducts stock

If `STRIPE_SECRET_KEY` is missing, Stripe is automatically disabled in checkout.

## Language switch

- Use the top navigation language pills: `中文` / `EN`
- Session-based language is applied for labels, headings, tables, and flash messages.

## Visual design panel

- Click `Design` in the top navigation to open the panel
- Adjustable variables:
  - Background color
  - Card color
  - Primary color
  - Text color
  - Corner radius
  - Shadow depth
  - Font scale
- `Save Style` stores settings in browser `localStorage`
- `Reset` restores defaults

## Project structure

```text
shopping-site/
  ├─ data/                  # SQLite database
  ├─ public/
  │  ├─ styles.css
  │  └─ theme-editor.js
  ├─ views/
  ├─ i18n.js                # zh/en dictionaries
  ├─ db.js                  # schema + migration + seed
  └─ server.js              # routes + business logic
```
