import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import nodemailer from 'nodemailer';
import { initializeMongo } from './initializeMongo.js';
import { closeMongoClient } from './mongoClient.js';
import { createAccountsRepository } from './repositories/accounts.js';
import { createTournamentsRepository } from './repositories/tournaments.js';
import { createAccountRouter, createAuthMiddleware } from './routes/accounts.js';
import { createTournamentRouter } from './routes/tournaments.js';
import { createRegistrationsRepository } from './repositories/registrations.js';
import { createRegistrationRouter } from './routes/registrations.js';
import { getStartupErrorMessage, hashOrganizerPassword, validateJwtSecret } from './startupConfig.js';
import { createShutdownHandler } from './shutdown.js';

const env = process.env;
const app = express();
const port = Number(env.PORT || 4000);
let databaseReady;
let httpServer;

app.use(cors({ origin: env.CLIENT_URL || 'http://localhost:5173' }));
app.use(express.json({ limit: '5mb' }));
app.use((req, res, next) => Promise.resolve(databaseReady).then(() => next()).catch(next));

async function sendMail({ to, subject, text, html }) {
  if (!env.EMAIL_HOST || !env.EMAIL_USER || !env.EMAIL_PASSWORD) {
    console.warn(`[mail unavailable] ${subject} -> ${to}`);
    return;
  }
  const transporter = nodemailer.createTransport({ host: env.EMAIL_HOST, port: Number(env.EMAIL_PORT || 587), secure: env.EMAIL_SECURE === 'true', auth: { user: env.EMAIL_USER, pass: env.EMAIL_PASSWORD } });
  await transporter.sendMail({ from: env.EMAIL_FROM || env.EMAIL_USER, to, subject, text, html });
}

const accounts = createAccountsRepository();
const tournaments = createTournamentsRepository();
const registrations = createRegistrationsRepository();
const auth = createAuthMiddleware({ accounts, jwtSecret: env.JWT_SECRET });
app.use('/api', createAccountRouter({
  accounts,
  jwtSecret: env.JWT_SECRET,
  clientUrl: env.CLIENT_URL || 'http://localhost:5173',
  sendMail
}));
app.use('/api', createTournamentRouter({ tournaments, auth }));
app.use('/api', createRegistrationRouter({ registrations, tournaments, auth }));
app.get('/api/health', (req, res) => res.json({ ok: true }));

app.use((error, req, res, next) => {
  const status = error.status === 413 ? 413 : 500;
  console.error(`API request failed: ${req.method} ${req.path} returned ${status} (${error.name || 'Error'}).`);
  res.status(status).json({ error: status === 413 ? 'Attachments are too large. Maximum total file size is 3 MB.' : 'Something went wrong. Please try again.' });
});

async function initializeApplication() {
  validateJwtSecret(env.JWT_SECRET);

  await initializeMongo();
  await accounts.ensureOrganizer({
    email: 'organizer.gambitguild@gmail.com',
    name: 'Gambit Guild Organizer',
    createPasswordHash: () => hashOrganizerPassword(
      env.ORGANIZER_SEED_PASSWORD,
      (password, rounds) => bcrypt.hash(password, rounds)
    )
  });
}

databaseReady = initializeApplication();
databaseReady.then(() => {
  if (!env.VERCEL) {
    httpServer = app.listen(port, () => console.log(`Gambit Guild API listening on http://localhost:${port}`));
  }
}).catch(async (error) => {
  console.error('Could not initialize application:', getStartupErrorMessage(error));
  try {
    await closeMongoClient();
  } catch {
    console.error('MongoDB client could not be closed cleanly.');
  }
  if (!env.VERCEL) process.exitCode = 1;
});

if (!env.VERCEL) {
  const shutdown = createShutdownHandler({
    databaseReady,
    getServer: () => httpServer,
    closeMongoClient
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      shutdown().catch(() => {
        console.error('Could not shut down the application cleanly.');
        process.exitCode = 1;
      });
    });
  }
}

export default app;
