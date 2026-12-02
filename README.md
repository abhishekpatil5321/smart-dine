# SMART DINE

QR-based restaurant menu and ordering app built with React, Vite, Node.js, and local MySQL.

## Set up MySQL

1. Start your local MySQL Server.
2. Open `database/schema.sql` in MySQL Workbench and execute it. It creates the `smart_dine` database and the customer, menu, table, booking, payment transaction, and admin tables. Re-run it for an existing database; `CREATE TABLE IF NOT EXISTS` adds the payment table without replacing existing data.
3. Copy `.env.server.example` to `.env.server` and enter your local connection settings and Razorpay test credentials. Keep the database password and Razorpay secret in `.env.server`; they are not exposed to the browser.
4. Run `npm install`.
5. In an interactive terminal, run `npm run create-admin`. The password is entered without being echoed and is stored as a scrypt hash in `Admin`.

The application uses `Food_Item.Food_Type` and `Food_Item.Image_URL` in addition to the columns in the submitted schema. Both are included in `database/schema.sql`. If you already created `Food_Item` from the original SQL, add them with:

```sql
ALTER TABLE Food_Item
  ADD COLUMN Food_Type VARCHAR(20) NOT NULL DEFAULT 'Veg',
  ADD COLUMN Image_URL VARCHAR(1000) NOT NULL DEFAULT '';
```

## Run locally

1. Run `npm run order-server` in one terminal.
2. Run `npm run dev` in a second terminal and open the local URL printed by Vite.
3. Open `/admin` and sign in with the administrator account you created.

The customer site is `/`. Guests can scan or enter a registered table number, browse the menu, and pay through Razorpay Checkout. The server calculates the amount from MySQL, verifies the payment signature and captured payment with Razorpay, and only then records the order in `Booking` and `Booking_Item`. Customer contact details are stored in `Customer`. Table capacity is checked before payment. Start with Razorpay test keys; switch to live keys only when ready to accept real payments. Admin API routes require a signed-in administrator; sessions expire after eight hours or when the server restarts.

Food images are saved in `public/uploads`, with their local URL stored in `Food_Item.Image_URL`.

## Build

`npm run build` creates the production bundle in `dist/`. Run the Node API alongside the deployed frontend and configure the MySQL environment variables on the server. QR codes use the current site origin, so generate them after deploying to the final domain.
