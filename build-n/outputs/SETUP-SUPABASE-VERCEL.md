# Put Gbolagade Gadgets online with Supabase and Vercel

I prepared this project to use Vercel for the web pages and API, and Supabase for hosted sign-in, the database, and product photos. Your existing purple design and separate customer and admin pages stay in place. The local `node server.js` version still uses its local SQLite file; the live version uses the Supabase database.

## Part 1: Create the Supabase project

1. Go to [supabase.com](https://supabase.com) and create a free project. Save the database password somewhere private; the app itself does not need that password.
2. Wait until Supabase says the project is ready. Open **Project Settings → API** (or the project **Connect** panel) and copy these three values somewhere private:
   - Project URL
   - Publishable key (older projects call it the `anon` key)
   - Secret key (older projects call it `service_role`)
3. In Supabase, open **SQL Editor → New query**. Open this project's `supabase/migrations/001_store.sql`, copy all of it into the SQL editor, then press **Run** once. This creates the tables and secure access rules. Do not run it repeatedly.
4. In Supabase, open **Authentication → URL Configuration**. Set **Site URL** to your Vercel website address after Part 2. Add that same address and its preview pattern to **Redirect URLs**, for example `https://your-site.vercel.app/**`.

## Part 2: Deploy the correct folder from GitHub

1. Push the updated project files to GitHub. Confirm that GitHub shows `package.json`, `index.html`, `admin.html`, `api`, and `supabase` in the folder you plan to deploy.
2. In Vercel choose **Add New → Project**, then import your GitHub repository.
3. Set **Root Directory** to the folder containing those files. In this workspace it is `build-n/outputs` relative to the repository root. If you pushed the contents of `outputs` directly into the top level of the GitHub repository, choose `.` instead.
4. Choose **Other** as the framework if Vercel asks. Leave the build command and output directory empty. Deploy once; the database keys are added next.

## Part 3: Connect Vercel to Supabase

In Vercel open your project → **Settings → Environment Variables**. Add each variable for **Production** (and Preview too if you want to test preview links):

| Name | Value |
| --- | --- |
| `SUPABASE_URL` | The Project URL from Supabase |
| `SUPABASE_PUBLISHABLE_KEY` | The Publishable key (or the older `anon` key) |
| `SUPABASE_SECRET_KEY` | The Secret key (or the older `service_role` key) |

The secret key must stay in Vercel. Never put it in a web page, GitHub, or a message. `SUPABASE_URL` must be the base **Project URL** (for example, `https://your-project.supabase.co`), not the Data API URL ending in `/rest/v1`. After adding the values, go to **Deployments**, open the latest deployment menu, and choose **Redeploy**. The health address should say `ok: true` and `database: connected`: `https://your-site.vercel.app/api/health`.

## Part 4: Make your first admin account

1. Open your live website and create an account with the email address you will use as the store administrator. Confirm the email if Supabase sends you a confirmation message.
2. In Supabase open **SQL Editor → New query** and run this, replacing the example email with the exact email used in step 1:

   ```sql
   update public.profiles p
   set role = 'admin'
   from auth.users u
   where p.id = u.id and lower(u.email) = lower('you@example.com');
   ```

3. Open `https://your-site.vercel.app/admin` and sign in with that account. The regular customer page does not show an admin link; you enter the admin address directly.

## Part 5: Turn on test payments and feedback email (optional)

Add these in Vercel **Settings → Environment Variables**, then redeploy:

- `STRIPE_SECRET_KEY` = your Stripe **test-mode** secret key beginning with `sk_test_`.
- `STRIPE_WEBHOOK_SECRET` = the signing secret for the Stripe test webhook you add below (begins with `whsec_`).
- `RESEND_API_KEY` = your Resend API key.
- `FEEDBACK_TO` = `1325pc050@gmail.com`.
- `FEEDBACK_FROM` = a sender address Resend has approved, such as `Gbolagade Gadgets <onboarding@resend.dev>` while testing.

To create the Stripe test webhook, open Stripe Dashboard and turn **Test mode** on. Go to **Developers → Webhooks → Add endpoint**, enter `https://your-site.vercel.app/api/stripe/webhook`, and select `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Open the new endpoint and copy its **Signing secret** into Vercel as `STRIPE_WEBHOOK_SECRET`, then redeploy. Keep both Stripe values private. The app also checks payment with Stripe after the customer returns to the shop; the webhook lets Stripe securely update the order if the customer closes the page before returning.

The app does not charge real money while `STRIPE_SECRET_KEY` begins with `sk_test_`. The reset-password and email-confirmation links also need the Vercel website address added under Supabase Authentication URL Configuration.

## Important: your old local records

The records in `data/gbolagade.sqlite` stay on your computer and are not copied to Supabase automatically. The live Supabase store starts with an empty catalogue. Add your real products again in the live admin page. Customers need to create new Supabase accounts; local password hashes cannot be reused for Supabase sign-in. Your local database file remains in the project folder as your old local copy.

## What happens when a customer uses the site

The browser displays the shop and sends API requests to Vercel. Vercel checks the customer's Supabase sign-in token and reads or changes the correct records in Supabase. Admin requests are checked for the `admin` role on the server. Supabase keeps the records after the browser or your computer closes. Stripe test checkout handles the test payment and the API updates the order after Stripe confirms it.

If anything shows an error, send me the error text or a screenshot. Do not send any secret keys or passwords.
