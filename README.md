# Gambit Guild

An initial chess platform foundation focused on secure authentication and user management.

## Run locally

1. Install dependencies from the repository root: `npm install`, `npm install --prefix frontend`, and `npm install --prefix backend`.
2. Install/start MySQL, then create `backend/.env` from `backend/.env.example` and enter the real MySQL username/password. The API creates the configured database and tables on startup.
3. Configure SMTP values to deliver verification, reset, and admin invitation emails.
4. Start both apps with `npm run dev`. The client runs at `http://localhost:5173` and proxies `/api` to the API on port `4000`.

PowerShell setup: `Copy-Item backend/.env.example backend/.env`, then edit `backend/.env` before starting the app. The backend cannot connect to MySQL until this file exists and the MySQL service is running.

Without SMTP settings, email messages are safely logged by the backend as undeliverable in development; codes and tokens are never returned by the API.

## Deploying to Vercel

Use two Vercel Projects connected to this repository: one with Root Directory `frontend` and one with Root Directory `backend`. Deploy the backend first, set `VITE_API_URL` on the frontend to the backend deployment URL, then set `CLIENT_URL` on the backend to the frontend deployment URL and redeploy the backend. See the Vercel dashboard for project environment variables; never commit `backend/.env`.
