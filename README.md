# Gambit Guild

A chess platform with verified user accounts, public tournament browsing, and organizer tournament publishing.

## Roles and tournaments

- Public sign-up supports Player, Parent, and Chief Arbitor. Existing Arbitor accounts and pending registrations migrate to Chief Arbitor on backend startup.
- The backend seeds `organizer.gambitguild@gmail.com` with the initial password supplied for this project. Set `ORGANIZER_SEED_PASSWORD` to override the initial password before first startup. Subsequent startups preserve the account's password.
- Login opens Home. The main navigation includes Home, Tournaments, About us, and Settings. Organizer accounts also see Admin options, where they can add tournaments.
- Tournament details, upcoming/past filters, brochures, and images are public. Tournaments and attachments are stored in MySQL, including on deployments with ephemeral filesystems.
- A brochure can be a PDF, PNG or JPEG (up to 1.5 MB). Up to three PNG/JPEG images can be attached (750 KB each); the combined limit is 3 MB.
- Tournament times are stored in UTC and displayed in IST. An event becomes past when its start time passes.
- Upcoming tournament registration requires a signed-in Player account. The form includes player, rating, payment, contact, and Aadhaar fields. Its Register button is intentionally disabled; no registration data or identity documents are submitted or stored yet.
- Account profile and password changes are under Settings. Existing administrator invitations remain available to administrator accounts there.

With the backend running, run `npm run test:integration --prefix backend` to verify the tournament API against the configured database. The check creates and removes its own temporary player and tournament fixtures.

## Run locally

1. Install dependencies from the repository root: `npm install`, `npm install --prefix frontend`, and `npm install --prefix backend`.
2. Install/start MySQL, then create `backend/.env` from `backend/.env.example` and enter the real MySQL username/password. The API creates the configured database and tables on startup.
3. Configure SMTP values to deliver verification, reset, and admin invitation emails.
4. Start both apps with `npm run dev`. The client runs at `http://localhost:5173` and proxies `/api` to the API on port `4000`.

PowerShell setup: `Copy-Item backend/.env.example backend/.env`, then edit `backend/.env` before starting the app. The backend cannot connect to MySQL until this file exists and the MySQL service is running.

Without SMTP settings, email messages are safely logged by the backend as undeliverable in development; codes and tokens are never returned by the API.

## Deploying to Vercel

Use two Vercel Projects connected to this repository: one with Root Directory `frontend` and one with Root Directory `backend`. Deploy the backend first, set `VITE_API_URL` on the frontend to the backend deployment URL, then set `CLIENT_URL` on the backend to the frontend deployment URL and redeploy the backend. See the Vercel dashboard for project environment variables; never commit `backend/.env`.
