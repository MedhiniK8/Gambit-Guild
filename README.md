# Gambit Guild(Chess)

A chess platform with verified user accounts, public tournament browsing, and organizer tournament publishing. The backend uses MongoDB Atlas and starts with a fresh database; historical MySQL data is not imported.

## Roles and tournaments

- Public sign-up supports Player, Parent, and Chief Arbitor. Organizer accounts are initialized by the backend.
- Login opens Home. The main navigation includes Home, Tournaments, About us, and Settings. Organizer accounts also see Admin options, where they can add tournaments.
- Tournament details, upcoming/past filters, brochures, and images are public. Tournament records and attachment bytes are stored in MongoDB.
- A brochure can be a PDF, PNG or JPEG (up to 1.5 MB). Up to three PNG/JPEG images can be attached (750 KB each); the combined limit is 3 MB.
- Tournament times are stored in UTC and displayed in IST. An event becomes past when its start time passes.
- Upcoming tournament registration requires a signed-in Player account. The form includes player, rating, payment, contact, and Aadhaar fields. Its Register button is intentionally disabled; no registration data or identity documents are submitted or stored yet.
- Account profile and password changes are under Settings. Administrator invitations are available to administrator accounts.

## Run locally

1. Use Node.js 20.19.0 or newer. Install the locked dependencies with `npm ci` at the repository root, then run `npm ci --prefix backend` and `npm ci --prefix frontend`.
2. Configure `backend/.env`. If it does not exist, copy `backend/.env.example`; otherwise preserve its valid `MONGODB_URI` and add the other settings. Set `MONGODB_URI` to your Atlas connection string and allow this machine's IP in Atlas Network Access. The backend uses the `gambit_guild` database and initializes its collections and indexes at startup.
3. Generate a JWT secret locally with `node -e "console.log(require('node:crypto').randomBytes(64).toString('hex'))"` and place the output in `JWT_SECRET`. Do not commit `backend/.env`.
4. On the first startup of a database without the organizer account, set `ORGANIZER_SEED_PASSWORD` to a password of at least 16 characters. Later startups preserve the existing organizer password.
5. SMTP settings are optional for backend startup. Configure `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_SECURE`, `EMAIL_USER`, `EMAIL_PASSWORD`, and optionally `EMAIL_FROM` with your own provider credentials to enable verification, reset, and invitation emails. Do not reuse exposed SMTP credentials. Without complete SMTP settings, email-dependent flows cannot deliver mail.
6. Run `npm run dev`. The client runs at `http://localhost:5173` and the API at `http://localhost:4000`. `npm run test --prefix backend` runs the safe backend unit tests.

## Deploying to Vercel

Use two Vercel Projects connected to this repository: one with Root Directory `frontend` and one with Root Directory `backend`. Deploy the backend first, set `VITE_API_URL` on the frontend to the backend deployment URL, then set `CLIENT_URL` on the backend to the frontend deployment URL and redeploy the backend. Configure `MONGODB_URI`, `JWT_SECRET`, and `ORGANIZER_SEED_PASSWORD` as appropriate in the Vercel dashboard; never commit `backend/.env`.
