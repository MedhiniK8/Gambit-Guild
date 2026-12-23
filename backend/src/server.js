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
import { createPhase4Repository } from './repositories/phase4.js';
import { createPhase4Router } from './routes/phase4.js';
import { createAuditLogsRepository } from './repositories/auditLogs.js';
import { createNotificationsRepository } from './repositories/notifications.js';
import { createCommunicationsRepository } from './repositories/communications.js';
import { createScoringRepository } from './repositories/scoring.js';
import { createRetentionRepository } from './repositories/retention.js';
import { createRetentionScheduler } from './retentionScheduler.js';
import { createPhase56Router } from './routes/phase5_6.js';
import { getStartupErrorMessage, hashOrganizerPassword, validateJwtSecret } from './startupConfig.js';
import { createShutdownHandler } from './shutdown.js';

const env = process.env;
const app = express();
const port = Number(env.PORT || 4000);
let databaseReady;
let httpServer;

const registrationJsonParser = express.json({ limit: '8mb' });
app.use(cors({ origin: env.CLIENT_URL || 'http://localhost:5173' }));
app.post('/api/tournaments/:id/registrations', registrationJsonParser);
app.post('/api/my/registrations/:id/resubmit', registrationJsonParser);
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
const phase4 = createPhase4Repository();
const auditLogs = createAuditLogsRepository();
const notifications = createNotificationsRepository();
const communications = createCommunicationsRepository();
const scoring = createScoringRepository();
const retention = createRetentionRepository({ auditLogs });
const retentionScheduler = createRetentionScheduler({ retention });
const auth = createAuthMiddleware({ accounts, jwtSecret: env.JWT_SECRET });
app.use('/api', createAccountRouter({
  accounts,
  jwtSecret: env.JWT_SECRET,
  clientUrl: env.CLIENT_URL || 'http://localhost:5173',
  sendMail,
  phase4,
  notifications
}));
app.use('/api', createTournamentRouter({ tournaments, auth, auditLogs, notifications, registrations, phase4 }));
app.use('/api', createRegistrationRouter({ registrations, tournaments, auth, auditLogs, notifications, phase4, accounts }));
app.use('/api', createPhase4Router({ phase4, accounts, tournaments, registrations, auth, auditLogs, notifications }));
app.use('/api', createPhase56Router({
  scoring,
  notifications,
  communications,
  auditLogs,
  retention,
  tournaments,
  registrations,
  phase4,
  accounts,
  auth
}));
app.get('/api/health', (req, res) => res.json({ ok: true }));

app.use((error, req, res, next) => {
  const status = error.status === 413 ? 413 : 500;
  console.error(`API request failed: ${req.method} ${req.path} returned ${status} (${error.name || 'Error'}).`);
  const isRegistrationUpload = /^\/api\/(tournaments\/\d+\/registrations|my\/registrations\/\d+\/resubmit)$/.test(req.path);
  const tooLargeMessage = isRegistrationUpload
    ? 'Registration documents exceed the 5 MB total limit.'
    : 'Attachments are too large. Maximum total file size is 3 MB.';
  res.status(status).json({ error: status === 413 ? tooLargeMessage : 'Something went wrong. Please try again.' });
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
    retentionScheduler.start();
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
    closeMongoClient,
    stopScheduler: () => retentionScheduler.stop()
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
