# Gbolagade Gadgets

## Hosting this app on GitHub + Vercel with Supabase

For the beginner-friendly hosted setup, follow [SETUP-SUPABASE-VERCEL.md](SETUP-SUPABASE-VERCEL.md). The deployed app uses Supabase for hosted accounts and store data, and Vercel for the pages and API. The original `node server.js` instructions below are for the local SQLite copy on your computer.

This is a small, real web application that runs on your computer. It keeps the current purple storefront design and serves the customer shop and the separate restricted back office from one local address.

## Why this technology

The app uses **Node.js** for the server and API, and **SQLite** for the database. Node.js runs the JavaScript already used by the site, and this version includes SQLite, so there is no extra database service or package installation to manage. SQLite stores the records in `data/gbolagade.sqlite` and keeps them after you close the site or restart your computer.

The store uses a test-mode **Stripe Checkout** session for payments. It does not charge real money when configured with a Stripe test key. Passwords are stored as salted, slow-to-check hashes. Sign-in sessions use an HttpOnly cookie; customer and administrator API access is checked on the server.

## Start it on Windows

1. Install Node.js 24 (or Node.js 22.5 or newer with built-in SQLite support).
2. Open PowerShell in this `outputs` folder.
3. Run `node server.js`.
4. Open [http://localhost:3000](http://localhost:3000). The separate back office is at [http://localhost:3000/admin](http://localhost:3000/admin).

The first start creates the database and copies the 16 catalogue listings already shown in the storefront into it as editable starter records. They have a starter stock quantity of 10; review the names, descriptions, prices, compatibility and quantities in the back office and update them to match your real inventory before accepting orders. Products subsequently added or edited in the back office are saved in the database. Uploaded product photos are kept in `uploads/`.

## Create the first administrator

Open a second PowerShell window in this folder and run:

```powershell
node server.js --create-admin admin@example.com "Choose-A-Private-Password-123" "Store Administrator"
```

Use your own email and a unique password of at least 12 characters. This creates an administrator account in the database. Then sign in at `/admin`. Customer accounts created from the storefront cannot grant themselves administrator access.

## Enable test checkout

Checkout intentionally stays disabled until a test secret is configured. This avoids inventing fake successful payments. In your Stripe account, copy a **test-mode** secret key that starts with `sk_test_`. Copy `.env.example` to `.env`, then replace `STRIPE_SECRET_KEY` with that test key. Add a long random `SESSION_SECRET`, save the file, and restart `node server.js`. Do not put a live key in this local demo, publish `.env`, or share it.

The customer is redirected to Stripe Checkout. On return, the server checks the Checkout Session with Stripe before recording the payment as paid and moving the order to Processing. In the Stripe test checkout, use one of Stripe's published test card numbers; the Stripe dashboard lists current test card details. No live charge is made with a test key. If the key is missing or invalid, the page displays a setup or provider error and does not claim that payment succeeded.

For more reliable updates when a customer pays but does not return to the shop, install Stripe CLI, sign in to your Stripe test account, and run:

```powershell
stripe listen --forward-to localhost:3000/api/webhooks/stripe
```

Copy the `whsec_...` value it prints into `STRIPE_WEBHOOK_SECRET` in `.env`, then restart the server and keep Stripe CLI running while testing. The webhook signature is checked before payment/order records are updated.

## Send website feedback to your Gmail inbox

The footer has links to X, Facebook and Instagram, plus a feedback form that asks only for an email address and message. The server sends feedback using Resend, an email delivery service; Gmail is the inbox receiving the message. The Resend API key stays on the server and must never be placed in browser code or shared in chat.

1. Create a Resend account and verify `1325pc050@gmail.com` as the account email.
2. In Resend, create an API key and copy it once. Keep it private.
3. Open the existing `.env` file in this `outputs` folder. Add these lines at the bottom, replacing `re_your_real_key_here` with your API key:

   ```text
   RESEND_API_KEY=re_your_real_key_here
   FEEDBACK_TO=1325pc050@gmail.com
   FEEDBACK_FROM=Gbolagade Gadgets <onboarding@resend.dev>
   ```

   Keep your existing Stripe lines in `.env`; do not replace the whole file. Resend's test sender is intended for testing with the email address registered to your Resend account. For sending to other people or broader use, verify a domain you own in Resend and use an address on that verified domain for `FEEDBACK_FROM`.
4. Save `.env`, stop the server in PowerShell with **Ctrl + C**, then start it again with `node server.js`.
5. Open the shop, scroll to the footer, and send a short test message using an email address you can check. Look in Gmail Inbox and Spam. Replies to the message will go to the email the customer entered.

The form shows a sending message, then success or a clear error if the mail service is not configured. The API limits repeated submissions to reduce spam. Never paste your Resend API key into a chat or public website.

## Password resets

The reset flow creates a single-use link that expires after 30 minutes. It prints the link in the PowerShell window running the server; the separate feedback-email setup does not change password-reset delivery. Open that link in the same browser. Before a public launch, connect the reset flow to a transactional email provider and stop printing reset links to server logs or responses.

## How the pieces communicate

```text
Customer or admin page
        │  HTTPS/HTTP requests with form data and JSON
        ▼
Node.js API (validates input and checks the signed-in user's role)
        ├── SQLite database (accounts, product catalogue, carts,
        │                   favourites, orders, payment records)
        └── Stripe test Checkout (secure test payment)
```

The browser displays the pages and sends requests such as `GET /api/products` or `POST /api/auth/login`. The server checks each request, applies the business rules, and reads or writes SQLite. It returns JSON for the page to display. When a customer checks out, the server totals prices from its own database (never from browser-supplied prices), records the order and payment attempt, and asks Stripe to create a test Checkout session. A Stripe response is verified before the app marks an order paid.

## What is included

- Customer sign-up, sign-in and sign-out; password reset; profile edits.
- Database-backed product catalogue, shopping bag, favourites and order history/status tracking.
- Separate administrator sign-in and role-protected API for products, customers, orders and payment records. Admins can suspend/restore customer accounts, update order status and recheck a payment with Stripe.
- Product photo upload (JPG/PNG/WebP up to 3 MB), product details including colors and compatible model/version, stock quantity, and order-status changes.
- Input checks, loading feedback, friendly error/success messages, and responsive storefront/back office layouts.
- Stripe test Checkout integration and optional signed webhook handling.
- Footer social links and a server delivered feedback form for customer suggestions and enquiries.

## Current scope and deployment

This is a local single-store setup. It binds to `localhost` for your computer, uses SQLite, and prints password-reset links to the local server window. Before putting it on the public internet, use HTTPS, set strong secrets, add an email delivery provider, review privacy/retention requirements, use a managed database with backups, and set up Stripe webhooks. Do not treat the local setup as production hosting.

## Verify the local app

With the server running, use another PowerShell window here and run `node smoke-test.js` and `node admin-test.js`. They check the customer and administrator APIs and clean up their temporary records. They do not contact Stripe or make payments.
