# Gambit Guild — Implementation Audit

Audit date: **2 December 2026 (Asia/Calcutta)**. Repository revision inspected: **`f1fba14`**.

Scope: the current repository, its tracked configuration and dependency manifests, and safe local checks. This is an implementation audit, not a penetration test or a live deployment certification. Application code, database data, and deployment state were not changed. Only this report was added. Environment credential files were not opened; credential values are deliberately omitted.

Evidence references below use repository-relative `file:line` notation and function names. Some source files put an entire React component on one line. Line references describe this revision, not future edits.

## 1. Executive Summary

**The repository contains an authentication foundation and a tournament discovery/publishing application. It does not yet implement operational player tournament registration.**

- **IMPLEMENTED, based on source:** signup with pending email verification, login, client logout, JWT-protected profile/password operations, public tournament lists and details, upcoming/past/all filtering, public brochure/image retrieval, organizer-only tournament creation, MySQL persistence queries, Home/About/Settings navigation, and responsive CSS.
- **PARTIALLY IMPLEMENTED:** profile management is read-only except passwords; Player registration is a form with an intentionally disabled button; role management includes a fixed organizer seed and an additional legacy administrator invitation flow, rather than a general four-role administration system. Parent and Chief Arbiter have account access but no domain-specific workflows.
- **NOT IMPLEMENTED:** registration submission, registration records, payment verification, private identity-document storage, participant management, tournament editing/deletion, and chess officiating workflows. The latter features extend beyond the explicit browsing/creation requirements and are identified as product gaps, not necessarily defects against a previously agreed milestone.
- **VERIFIED WORKING during this audit:** frontend production compilation into a temporary directory; JavaScript syntax checks; four isolated checks of the database CA loader. These do **not** verify authentication, SMTP, SQL execution, browser rendering, or any business workflow end to end.
- **UNCERTAIN:** actual Aiven database contents/connectivity, configured Brevo SMTP delivery, Vercel deployment correctness, and current production behavior. No database access, real email delivery, app startup, or deployment was attempted.

The most important risks found in source are a hardcoded fallback organizer credential, startup logic that re-grants organizer privileges to a fixed account, missing request throttling, lack of JWT invalidation after password changes, and non-atomic consumption of password-reset/invitation tokens. No credential value is reproduced here.

The repository's existing database integration test was **not run**: it opens the configured database, inserts records, signs a token using the configured JWT secret, publishes tournaments, and deletes its fixtures. App startup was also avoided because it performs schema/role/account mutations automatically.

### Classification rules

| Status | Meaning in this report |
| --- | --- |
| IMPLEMENTED | A substantive code path exists for the feature. Runtime success is not implied. |
| PARTIALLY IMPLEMENTED | Relevant code exists, but an important part of the named capability is absent or incomplete. |
| NOT IMPLEMENTED | No functional implementation was found in the inspected application. |
| UNCERTAIN | Source cannot establish the external configuration, live state, or behavior. |
| VERIFIED WORKING | A check executed during this audit confirmed the specifically stated behavior. |

## 2. Actual Technology Stack

Sources: root `package.json`, `frontend/package.json`, `backend/package.json`, all three version-3 lockfiles, and local `npm ls --depth=0` results. Installed versions are local observations, not proof of deployed versions or security patch status.

| Layer | Manifest declaration | Locally installed | What the code actually uses |
| --- | --- | --- | --- |
| Frontend | React / React DOM `^18.3.1` | Both `18.3.1` | Functional components, hooks, React context; `createRoot` in `frontend/src/main.jsx:8`. |
| Routing | React Router DOM `^6.28.0` | `6.30.6` | `BrowserRouter`, nested routes, `NavLink`, `Navigate`, `Outlet`. |
| Bundling | Vite `^6.0.5`, React plugin `^4.3.4` | `6.4.3`, `4.7.0` | JSX transformation, development API proxy, production static bundle. |
| Icons / styling | Lucide React `^0.468.0` | `0.468.0` | Lucide icons and handwritten CSS; Google Fonts imported by the stylesheet. No Tailwind or component framework. |
| Backend | Express `^4.21.2` | `4.22.3` | One ESM Express application with inline handlers in `backend/src/server.js`. |
| Database driver | mysql2 `^3.11.5` | `3.24.5` | Promise-based connections, pool, parameterized SQL, explicit transactions. No ORM. |
| Authentication | jsonwebtoken `^9.0.2`, bcryptjs `^2.4.3` | `9.0.3`, `2.4.3` | Signed bearer JWTs and bcrypt password hashes. |
| Email | Nodemailer `^6.9.16` | `6.10.1` | Generic SMTP transport. No Brevo SDK or provider-specific integration. |
| Configuration / CORS | dotenv `^16.4.7`, cors `^2.8.5` | `16.6.1`, `2.8.6` | `.env` loading and a single configured browser origin. |
| Root development tooling | concurrently `^9.1.2` | `9.2.4` | Launches backend/frontend development scripts together. |
| Local runtime | No Node engine pin found | Node `v22.19.0`, npm `10.9.3` | Audit execution environment only. |
| Database hosting | Intended Aiven | UNCERTAIN | Generic MySQL configuration and optional CA-verified TLS; no code proves the live provider or database version. |
| Email hosting | Intended Brevo | UNCERTAIN | Generic `EMAIL_*` environment keys; no inspected source proves configured provider or delivery. |
| Deployment | Intended Vercel | UNCERTAIN operationally | Frontend rewrite configuration, backend default export and `VERCEL` startup branch, plus README instructions. |

No TypeScript, Redux, API schema library, migration framework, automated lint configuration, browser test framework, payment SDK, or chess engine dependency was found.

## 3. Repository Structure

```text
Gambit-Guild/
  package.json, package-lock.json     Root dev/build/start commands
  README.md                         Setup, roles, attachments, deployment notes
  .gitignore                        Dependencies/builds/environment/certificates ignored
  backend/
    package.json, package-lock.json
    .env.example                    Configuration key template
    schema.sql                      Six CREATE TABLE definitions
    src/
      server.js                     Express routes, auth, mail, initialization/seed
      databaseCa.js                 CA configuration/file helper
    test/
      tournaments.integration.js    Database-mutating API integration check
  frontend/
    package.json, package-lock.json
    .env.example                    API base URL key
    index.html                      Root mount and module entry
    vite.config.js                  React plugin and local API proxy
    vercel.json                     SPA catch-all rewrite
    src/
      main.jsx                      BrowserRouter + AuthProvider + App
      App.jsx                       Auth pages, home, settings, route tree
      styles.css                    Shared styles and media queries
      context/AuthContext.jsx       Session restore/login/client logout
      services/api.js               JSON API client and asset URL helper
      pages/Tournaments.jsx         Navigation, lists/details/forms/about
      components/
        AuthLayout.jsx, Brand.jsx, PasswordField.jsx,
        ProtectedRoute.jsx, Toast.jsx
  docs/
    GAMBIT_GUILD_IMPLEMENTATION_AUDIT.md  This report
```

There are no separate controllers, repositories, service-layer backend modules, migrations directory, CI workflow, or infrastructure-as-code files in the tracked inventory. Most backend behavior is in one 276-line file; several frontend components are compressed into very long lines. Generated output and dependency directories were excluded from application-source analysis. Lockfile root dependency metadata was checked against the manifests.

Entry points: frontend `index.html` → `src/main.jsx` → `App`; backend package `start`/`dev` → `src/server.js`. Root `dev` runs both packages; root `build` builds only the frontend; root `start` starts only the backend.

## 4. Implemented Features

These are **source-supported implementations**, unless explicitly marked otherwise. Section 14 supplies the feature-by-feature evidence matrix.

1. **Account creation and verification:** `Register`, `VerifyEmail`, and the register/verify/resend API handlers store pending registrations separately and create users after OTP validation.
2. **Account access and recovery:** `Login`, `ForgotPassword`, `ResetPassword`, settings `Dashboard`, `AuthProvider`, `auth`, and password handlers provide credential checking, recovery links, profile retrieval, and password changes.
3. **Public tournament discovery:** `Tournaments`, `TournamentDetails`, and the three public tournament/asset GET handlers provide lists, filters, event metadata, brochures, and image galleries.
4. **Organizer publishing:** `OrganizerAdmin` and `POST /api/tournaments` accept event fields and optional attachments, with backend organizer authorization and a transaction for tournament/assets.
5. **Navigation:** shared `SiteLayout` and the `App` route tree provide Home, Tournaments, About us, Settings, conditional Admin options, and client logout.
6. **Persistence definitions:** `backend/schema.sql` defines users, pending registrations, recovery tokens, administrator invitations, tournaments, and tournament assets. SQL operations reference these exact tables.
7. **Build/helper verification:** production frontend compilation and isolated CA-loader behavior passed in this audit. This is narrower than a working deployed application.

## 5. Partially Implemented Features

| Capability | Implemented portion | Important gap | Evidence |
| --- | --- | --- | --- |
| Player tournament registration | All requested fields, login/Player checks, past-event redirect | Submit handler only prevents default; Register is disabled; no registration API/table | `frontend/src/pages/Tournaments.jsx:61`, `TournamentRegistration`; schema/API inventory |
| Profile management | Read name/email/role; change password | No profile edit form or update endpoint | `frontend/src/App.jsx:29`, `Dashboard`; `server.js:137` |
| Four-role management | Public role allowlist; organizer seed/guard; migration of old role values | Additional `ADMIN` role; no general organizer provisioning/revocation UI; Parent/Chief Arbiter have no special workflows | `server.js:18`, `adminOnly`, `organizerOnly`, `initializeDatabase`; schema roles |
| Email workflows operationally | OTP and recovery generation plus generic SMTP calls | No delivery verification here; missing SMTP settings can still produce a success response | `server.js:35`, `sendMail`; register/resend/forgot handlers |
| Session lifecycle | JWT login, restoration, seven-day expiry, local logout | No server logout/revocation, refresh flow, password-change token invalidation | `AuthContext.jsx:7`; `server.js:44`, `signUser`, `auth` |
| Tournament lifecycle/history | Create, list, detail; previous start dates remain queryable | No edit/cancel/delete, end time, results, rounds, participant history or audit log | `Tournaments.jsx`; tournament API; `schema.sql:48` |
| Responsive/accessibility quality | Media queries, wrapping/grid rules, labelled controls, alert/loading roles, focus styling | Browser/mobile/accessibility behavior unverified; nested branding links and weak password-field constraints remain | `styles.css`; `SiteLayout`; `Brand`; `PasswordField` |
| Deployment readiness | Frontend SPA rewrite; exported Express app; environment instructions | No verified deployment, backend deployment manifest, CI, or hosted smoke-test evidence | `frontend/vercel.json`; `server.js:268`; `README.md:29` |

The disabled registration form is consistent with the documented current milestone (`README.md:13`). It is still incomplete relative to the audit requirement for submission and storage.

## 6. Missing Features

**NOT IMPLEMENTED in the inspected source:**

- Tournament registration POST endpoint, registration service, validation, confirmation, and persistence table/relationship.
- Server-side rules for registration eligibility/deadlines, duplicate entry prevention, and participant capacity. No such submission path exists to enforce them against.
- Actual processing of the registration form's bank/payment/UPI fields, payment verification, receipts, or reconciliation.
- Upload/storage/access controls for player Aadhaar documents. The existing public tournament asset API is not a private identity-document implementation.
- Editing name/email/profile details, account deletion, and account-level session management.
- Parent-to-child relationships, registering on a child's behalf, or parent-specific pages.
- Chief Arbiter assignments, pairings, results, standings, dispute handling, or tournament officiating pages.
- Organizer participant review/approval, tournament update/cancellation, and general organizer account administration.
- Safe isolated authentication/database test suite, automated frontend tests, lint script/configuration, test coverage reports, and CI execution.

No claim is made that all these product capabilities were required for the earlier limited milestone. They identify the boundary of the current implementation versus a complete chess tournament management system.

## 7. User Role and Permission Analysis

The intended role name is **Chief Arbiter**. The code actually uses **`CHIEF_ARBITOR`** and displays **“Chief Arbitor”** (`App.jsx:13`; `schema.sql:6,17`). This is a naming mismatch, not evidence of two different roles. The schema also retains **`ADMIN`**, beyond the four intended roles.

Shared public pages: `/`, `/tournaments`, `/tournaments/:id`, `/about`, `/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password/:token`. `/admin-invite/:token` is publicly routed but only an authenticated matching invitee can accept at the backend. `/dashboard` redirects to Home.

| Role | Accessible protected pages | Operations and protected APIs | Restrictions and missing work |
| --- | --- | --- | --- |
| Visitor | None; Settings and registration paths redirect to login | Public auth requests and public tournament/asset GETs | Cannot POST tournaments; can follow Register now to login; signup offers only three public roles. |
| Player (`PLAYER`) | `/settings`; upcoming `/tournaments/:id/register` | `GET /api/user/profile`, `POST /api/auth/change-password`; invitation acceptance if personally invited | Cannot publish tournaments; registration has no submission; no registration history. |
| Parent (`PARENT`) | `/settings` | Same shared profile/password APIs; matching invitation acceptance | Registration page shows Player-account-required message; no child accounts/relationships or parent operations. |
| Chief Arbiter (`CHIEF_ARBITOR`) | `/settings` | Same shared profile/password APIs; matching invitation acceptance | Cannot publish/register as a player in this role; no officiating-specific operations. |
| Organizer (`ORGANIZER`) | `/settings`, `/admin` | Shared profile/password APIs plus `POST /api/tournaments`; matching invitation acceptance | Public signup blocked server-side; cannot register as Player; cannot use legacy admin-invite creation; no tournament edit/delete/participant APIs. |
| Legacy Administrator (`ADMIN`) | `/settings`, including invitation form | Shared profile/password APIs; `POST /api/admin/invite`; matching invitation acceptance | Not publicly selectable or seeded by current code; expressly fails organizer-only creation guard; no Admin options nav link. |

`ProtectedRoute` checks login, not roles; role-specific page checks are inside `TournamentRegistration` and `OrganizerAdmin`. Backend tournament creation independently checks `auth` and `organizerOnly`, so hiding navigation is not its only protection. `adminOnly` independently protects invitation creation. Ordinary password/profile routes operate on `req.user.id`, not a caller-supplied user ID.

Organizer provisioning is fixed-account startup logic (`initializeDatabase`, `server.js:258`): insert with a bcrypt-hashed seed password if absent; otherwise force that account's role to Organizer and fill missing verification time without changing its password. Pending registration for that address is deleted. There is no role-management endpoint for additional organizers. Old `ARBITOR` rows and pending rows are converted to `CHIEF_ARBITOR` after an enum expansion; the old enum value is then removed. None of these migrations was executed in this audit.

## 8. Frontend Analysis

### Pages and behavior

| Page/component | Source evidence | Behavior and limits |
| --- | --- | --- |
| `Home` | `App.jsx:17` | Chess-themed landing page and link to tournaments; default destination after login. No personalized tournament feed. |
| `Login` | `App.jsx:19` | Calls context login; accepts a redirect beginning `/` but not `//`; defaults to `/`. This internal-path check is not a full redirect security analysis. |
| `Register` | `App.jsx:21` | Sends name/email/password/confirmation/role; handles general and some field-specific errors; routes to email verification. |
| `VerifyEmail` | `App.jsx:23` | Six-character numeric entry filtering, verify/resend calls, success and login link. Backend—not this field—enforces actual validity/expiry. |
| `ForgotPassword`, `ResetPassword` | `App.jsx:25,27` | Recovery request and token-bearing password reset form. |
| Settings `Dashboard` | `App.jsx:29` | Name/email/role display and password form; legacy Admin invitation form. Does not edit profile attributes. |
| `AdminInvite` | `App.jsx:31` | Matching-invite acceptance; manually updates context role to Admin on success. Auth state loading is not explicitly handled here. |
| `SiteLayout` | `Tournaments.jsx:11` | Requested navigation and organizer-only Admin options; logout removes local session then navigates Home. |
| `Tournaments` | `Tournaments.jsx:22` | Default upcoming filter; upcoming/past/all server queries; loading/error/empty/card states. No pagination/search. |
| `useTournament`, `TournamentDetails` | `Tournaments.jsx:37,44` | Fetch details; event metadata, brochure links, images; upcoming eligible users get Register now. |
| `TournamentRegistration` | `Tournaments.jsx:61` | Logged-in Player form; blocks past event at render; intentionally passive submit. |
| `OrganizerAdmin` | `Tournaments.jsx:83` | Add-new interface, browser field checks, attachment size/count checks, Base64 encoding, POST and redirect to detail. |
| `About` | `Tournaments.jsx:105` | Static community description and link to tournaments. |

### Registration field inventory

`TournamentRegistration` includes full name*, date of birth*, optional FIDE ID, address*, optional Rapid/Blitz/Standard ratings, bank payment details*, amount paid*, UPI transaction ID*, mobile*, alternative mobile*, Aadhaar photo*, and State Chess Association ID*. Ratings have numeric bounds; amount has minimum zero/decimal step; date has a maximum derived from the browser's current date; identity photo accepts PNG/JPEG. Telephone inputs have no format/length rule. No field is transmitted or persisted by this form.

### Validation, feedback, and layout

- Native HTML `required`, input types, min/max and selected max lengths provide some browser validation. The reusable `PasswordField` (`components/PasswordField.jsx:3`) has no `required` or `minLength`, despite registration saying all fields are required. Backend validation handles password length/matching.
- `Toast` renders `role="alert"`; protected page hydration and tournament fetches show loading states. Login/signup/verification/reset/publishing use busy states. Forgot/change password and invitation acceptance lack consistent busy/double-submit protection; some auth pages can retain stale success/error messages.
- CSS contains 1000/800/600/500px media queries, grid collapse, wrapping navigation, mobile auth layout, focus-visible rules and disabled button styles (`styles.css`). These are **IMPLEMENTED** layout rules; actual device usability is **UNCERTAIN** without browser testing.
- `SiteLayout` wraps `Brand` in `NavLink`, while `Brand` already returns a `Link` (`Tournaments.jsx:14`, `Brand.jsx:2`). This produces nested anchors, invalid interactive markup, and potential browser/accessibility warnings.
- Fetch effects use an `active` flag to ignore stale completion after unmount; requests are not aborted. There is no route-level error boundary, retry policy, or centralized session-expiry handler.
- Google Fonts are external runtime resources. Offline font loading and visual fallback were not tested. No accessibility conformance or screenshot review was performed.

## 9. Backend API Analysis

All **15** routes are declared inline in `backend/src/server.js`. Status **IMPLEMENTED** below means route/control/query code exists; every route remains runtime-unverified in this audit. Even `/api/health` passes through the global database-ready middleware (`server.js:24`); it is not an independent liveness check.

| Method | Endpoint | Purpose | Authentication | Allowed roles | Database operations | Implementation status |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/api/health` | Return `{ok:true}` | None | Everyone | No route SQL; waits for database initialization | IMPLEMENTED; line 64; not called by frontend |
| POST | `/api/auth/register` | Validate credentials/role, create or replace pending signup, send OTP | None | Publicly selects Player/Parent/Chief Arbitor only | Read users by email; upsert pending registration | IMPLEMENTED; line 66; delivery unverified |
| POST | `/api/auth/verify-email` | Check OTP and promote pending signup | None; email + OTP | Pending public-role applicant | Read pending; increment failures; transaction inserts user and deletes pending | IMPLEMENTED; line 90 |
| POST | `/api/auth/resend-verification` | Issue fresh OTP after one-minute cooldown | None; email | Pending applicant | Read pending; update code/hash/expiry/attempts/send time | IMPLEMENTED; line 102; register route bypasses cooldown |
| POST | `/api/auth/login` | Verify hash and return JWT/public user | None; credentials | Any stored user role | Read user by email | IMPLEMENTED; line 110 |
| POST | `/api/auth/forgot-password` | Generic recovery response and email link | None; email | Any existing user; generic reply otherwise | Read user; invalidate unused reset tokens; insert new token | IMPLEMENTED; line 117 |
| POST | `/api/auth/reset-password` | Validate token and replace password | Reset token in body, not bearer login | Account linked to token | Select valid unused reset; update user hash; mark token used | IMPLEMENTED; line 124; non-atomic sequence |
| POST | `/api/auth/change-password` | Verify current password and set new one | Bearer JWT | All authenticated roles | Read current user's hash; update same user | IMPLEMENTED; line 131 |
| GET | `/api/user/profile` | Return current public user fields | Bearer JWT | All authenticated roles | `auth` selects current user | IMPLEMENTED; line 137 |
| GET | `/api/tournaments` | Public list; optional upcoming/past/all status | None | Everyone | SELECT tournaments; UTC start-date predicate and sorting | IMPLEMENTED; line 149 |
| GET | `/api/tournaments/:id` | Public metadata and attachment references | None | Everyone | SELECT tournament and asset metadata | IMPLEMENTED; line 157; missing ID returns 404 |
| GET | `/api/tournament-assets/:id` | Public brochure/image bytes | None | Everyone | SELECT asset MIME/content | IMPLEMENTED; line 164; missing asset returns 404 |
| POST | `/api/tournaments` | Publish event and optional assets | Bearer JWT + `organizerOnly` | Organizer only; Admin is not implicitly allowed | Transaction: INSERT tournament; INSERT assets | IMPLEMENTED; line 170; rollback on errors |
| POST | `/api/admin/invite` | Email an existing account an Admin invitation | Bearer JWT + `adminOnly` | Legacy Admin only | Read target; invalidate prior invitations; insert invitation | IMPLEMENTED; line 203; expiry is 72 minutes |
| POST | `/api/admin/accept-invite` | Promote authenticated matching invitee to Admin | Bearer JWT plus valid invitation token | Any authenticated role whose email matches invitation | Select invitation; update user role; mark invitation accepted | IMPLEMENTED; line 210; non-atomic sequence |

### Validation and authorization observations

- Every protected route uses backend `auth`; tournament creation also uses `organizerOnly`. No unguarded tournament-creation route was found.
- Public GETs intentionally expose published tournament assets; this is not evidence of missing authorization for those public resources.
- There is no player-registration backend endpoint, so the frontend's login/role/date gating cannot be credited as server enforcement of registration rules.
- `/api/admin/accept-invite` correctly requires the invited email to match the authenticated account. Its role update changes the account's single role; it does not grant multiple independent role memberships.
- `/api/admin/invite` describes the target as verified, but only queries whether a user row exists; it does not check `email_verified_at`. Normal verified signup creates users with this field set, but nullable/manually provisioned rows are possible in the schema.
- All frontend API calls have matching routes. No existing route other than health lacks a frontend caller. Legacy Admin routes are conditionally reachable rather than automatically unused; current code does not bootstrap an initial Admin.

## 10. Database Analysis

### Evidence boundary and connection implementation

**All six tables below are confirmed by schema definitions and referenced by application SQL. None is confirmed to exist in the live database during this audit.** No query-only application table was found. There is no tournament-registration table.

`initializeDatabase` (`server.js:218`) validates presence of required configuration keys; creates a MySQL connection with host/port/user/password; optionally enables TLS with CA and `rejectUnauthorized:true`; optionally creates a sanitized database name; creates a pool with `connectionLimit:10` and `dateStrings:true`; executes semicolon-separated schema statements; conditionally alters role enums; and provisions the fixed organizer account. `loadDatabaseCa` (`databaseCa.js:3`) handles environment PEM text/escaped newlines or a local CA file.

There is no versioned migration history or schema-version table. `CREATE TABLE IF NOT EXISTS` does not reconcile arbitrary changes to existing tables. Only role changes have explicit upgrade logic. The initialization promise gates every request, and importing the server module immediately starts initialization. Therefore importing or launching the app is not read-only.

### Schema inventory

| Table / schema source | Columns and identifiable types | Constraints and relationships |
| --- | --- | --- |
| `users`, `schema.sql:1` | `id BIGINT UNSIGNED`; `name VARCHAR(100)`; `email VARCHAR(255)`; `password_hash VARCHAR(255)`; `role ENUM(PLAYER,PARENT,CHIEF_ARBITOR,ORGANIZER,ADMIN)` default Player; nullable `email_verified_at DATETIME`; `created_at`, `updated_at DATETIME` | Auto-increment primary key; unique email; name/email/hash/role non-null; created/updated default current time; updated auto-changes. Single-role storage. |
| `pending_registrations`, line 12 | `id BIGINT UNSIGNED`; `name VARCHAR(100)`; `email VARCHAR(255)`; `password_hash VARCHAR(255)`; role enum restricted to the three public types; `verification_code_hash CHAR(64)`; `verification_expires_at DATETIME`; `verification_attempts TINYINT UNSIGNED` default 0; `last_code_sent_at`, `created_at DATETIME` | Auto-increment primary key; unique email; fields non-null; no user FK because account has not been created. Re-registration overwrites existing pending credentials/code/attempt state. |
| `password_reset_tokens`, line 25 | `id`, `user_id BIGINT UNSIGNED`; `token_hash CHAR(64)`; `expires_at DATETIME`; nullable `used_at DATETIME`; `created_at DATETIME` | Auto-increment primary key; unique token hash; indexed user ID; FK to `users.id ON DELETE CASCADE`. One user can have many historical reset tokens. |
| `admin_invitations`, line 36 | `id`, `invited_by BIGINT UNSIGNED`; `invited_email VARCHAR(255)`; `token_hash CHAR(64)`; `expires_at DATETIME`; nullable `accepted_at DATETIME`; `created_at DATETIME` | Auto-increment primary key; unique token hash; indexed invited email; inviter FK to users with delete cascade. Invited email is not an FK to a target user. |
| `tournaments`, line 48 | `id`, `created_by BIGINT UNSIGNED`; `name VARCHAR(200)`; `venue VARCHAR(300)`; `starts_at DATETIME`; `prize_pool VARCHAR(100)` default empty; `associations VARCHAR(500)`; `description TEXT`; `created_at DATETIME` | Auto-increment primary key; start-time index; creator FK to users; all columns non-null. No creator delete cascade is declared. Prize pool is free text, not a numeric amount. |
| `tournament_assets`, line 62 | `id`, `tournament_id BIGINT UNSIGNED`; `kind ENUM(BROCHURE,IMAGE)`; `name VARCHAR(200)`; `mime_type VARCHAR(50)`; `content MEDIUMBLOB` | Auto-increment primary key; non-null fields; tournament FK with delete cascade. No SQL uniqueness/count constraint for brochure/image limits; route code enforces counts. |

Relationships: user → many reset tokens; user → many invitations sent; user → many tournaments created; tournament → many assets. No parent-child, arbiter-assignment, player-entry, payment, game, result, or standing entity is defined.

### Tournament persistence and history

- Event creation stores an ISO-derived UTC value in a timezone-less `DATETIME`; public serialization appends `Z`. The list compares start times with `UTC_TIMESTAMP()` (`server.js:144–155`). Frontend display is explicitly IST (`Tournaments.jsx:9`).
- “Past” means **the start time has passed**, not that play actually finished. There is no end time, registration deadline, cancellation flag, or explicit completed status.
- Past rows remain queryable; this is historical event metadata, not result history, immutable snapshots, or an audit trail.
- Assets are database BLOBs, not filesystem uploads or object-storage references. This avoids reliance on persistent local deployment disk but increases database/storage/response load.
- There is no pagination, cleanup job for expired pending/token records, backup procedure, retention policy, or migration rollback implementation in the repository.
- OTP expiry uses application `Date` values, MySQL date serialization, SQL `NOW()`, and `dateStrings:true` parsing without explicit connection/session timezone configuration. Timezone consistency is an **unverified risk**, not a demonstrated failure. Tournament UTC handling is more explicit than token handling.

## 11. Authentication and Security Analysis

### Implemented controls

| Area | Code evidence | Assessment |
| --- | --- | --- |
| Password storage | Register/reset/change/organizer seed call `bcrypt.hash(...,12)`; login/change use `bcrypt.compare` | Password hashing is implemented; no plaintext password database column or normal password response found. A fallback seed credential is nevertheless in source. |
| JWT creation/verification | `signUser`, `auth`, `server.js:44–57` | Seven-day signed JWT with user ID subject; bearer header required; database user fetched each protected request, so role decisions use current stored role. JWT secret is required but strength is not validated. No explicit issuer/audience configuration. |
| OTP | `register`, `verify-email`, `resend-verification` | Cryptographic six-digit generation; SHA-256 stored hash; 15-minute expiry; five-attempt check; one-minute cooldown on resend endpoint only. |
| Password recovery | `newToken`, `hashToken`, forgot/reset handlers | 32 random bytes encoded as hex; stored SHA-256 hash; 30-minute expiry; unused/expiry lookup; new request marks prior unused resets used; generic forgot response. |
| Role authorization | `allowedRoles`, `organizerOnly`, `adminOnly`, matching email on invitation acceptance | Organizer/Admin cannot self-select through signup; publishing is server-protected; invitation identity binding exists. |
| SQL injection resistance | Most SQL values are supplied as `?` parameters | No direct interpolation of user-controlled SQL values was found. Status/order fragments come from fixed branches; migration table names are a fixed list; database-name identifiers are sanitized. This is source review, not injection testing. |
| CORS | `cors({origin: env.CLIENT_URL || local fallback})`, line 22 | Single configured origin, not a wildcard. CORS is browser policy, not an API authorization boundary. Production origin correctness unverified. |
| Asset validation | Tournament POST, lines 181–191 | Kind/count/name/Base64/type-prefix/size checks; one brochure, up to three images; 1.5 MB brochure, 750 KB/image, 3 MB total; `nosniff` on asset responses. Prefix validation is not full document parsing or malware scanning. |
| Secret handling | `.gitignore`; example configuration keys; environment reads | Environment and certificate patterns are ignored; tracked sensitive-file-name scan found no matching credential files. Git history, local secret contents, provider dashboards, and logs were not audited. |
| Client output/error controls | `publicUser`, React text rendering, generic 500 response | Password hashes/tokens are not included in profile responses. No `dangerouslySetInnerHTML` use found. Raw server errors are logged; production log handling remains unverified. |

### Evidence-based risks and limitations

| ID / priority | Finding and source | Consequence and evidential limit |
| --- | --- | --- |
| S1 — High | Hardcoded fallback organizer password in `initializeDatabase` (`server.js:261`), also used by integration test login | A fresh environment without an override provisions privileged access using a source-known credential. Live password/override is unknown; the credential value is not reproduced. |
| S2 — High | Startup forces the fixed account back to Organizer and marks it verified (`server.js:263`) | Manual demotion/unverification is undone at restart. Fixed-email collision with an existing account results in promotion while its password is preserved. Provisioning needs an explicit lifecycle rather than recurring privilege repair. |
| S3 — High | No login/signup/forgot-password request rate limiter; full register upsert resets attempts/send time (`server.js:66–108`) | Password guessing and email abuse are not bounded by application throttling. Re-registering a pending email bypasses resend cooldown and resets failed-attempt state; the OTP is regenerated, so this is not evidence that one unchanged OTP can be guessed indefinitely. External gateway limits, if any, are unknown. |
| S4 — High | JWT validation checks signature/user existence only; logout is local; password mutations do not invalidate JWTs (`signUser`, `auth`, `AuthProvider.logout`) | A previously issued/stolen token remains valid until expiry after logout or password change/reset. No session version, denylist, or revocation endpoint exists. |
| S5 — Medium | Reset token and admin invitation are selected, then consumed through separate updates without a transaction/conditional claim (`server.js:124–129,210–213`) | Concurrent requests can both pass an unused-token read. A failure between updates can leave partial state. Actual races were not exercised. Email verification also reads its pending row before its transaction, without locking/conditional consumption. |
| S6 — Medium | Missing SMTP configuration makes `sendMail` log and return; handlers still report success (`server.js:35–42`) | UI can claim an OTP/link/invitation was sent when delivery was not attempted. SMTP failures after database writes can leave state already mutated. No queue, retry/outbox or delivery-state tracking exists. |
| S7 — Medium | Login/auth do not check `email_verified_at`; Admin invite target lookup checks existence only (`server.js:46–57,110–114,205`) | Nullable/unverified user rows introduced outside normal signup would still authenticate or qualify as targets. Normal signup does create verified user rows; this is not a demonstrated bypass of its OTP step. |
| S8 — Medium | JWT stored in `localStorage` (`AuthContext.jsx:7–9`) | Any same-origin script execution could read it. This is an exposure characteristic, not proof of an existing XSS injection vulnerability. No application security-header/CSP middleware is configured in source. Hosting may add headers; unverified. |
| S9 — Medium | Incomplete field/type validation and generic exception handling (`passwordError`, auth handlers, error middleware) | Email has no explicit maximum despite DB length; passwords have only a minimum; malformed JSON/other client errors become generic 500 except body-size 413. Authentication middleware turns database exceptions into 401, obscuring outages. |
| S10 — Medium | No pagination; 5 MB JSON parser; Base64 file reads and public BLOB responses (`server.js:23,149,164,170`; `encodeFile`) | Resource/cost pressure grows with event counts and concurrent uploads/downloads. Limits exist, but no application request throttling or per-organizer quota. Platform request limits were not evaluated. |
| S11 — Medium | Automatic DDL and account writes on import/startup (`initializeDatabase`) | Runtime requires schema-changing privilege and risks concurrent cold-start migration/seed conflicts. The initial select-then-insert seed is not atomic. No startup migration lock or version history exists. |
| S12 — Low/clarification | Admin invitation uses `expiry(72)` where helper unit is minutes (`server.js:30,206`) | Actual invitation lifetime is 72 minutes. Do not document it as 72 hours without changing the code; intended duration is unspecified. |

Additional boundaries: password reset does not necessarily invalidate other outstanding token types; API error responses do not expose SQL directly, but `console.error(error)` can include operational details in server logs. No production-secret values, installed-package vulnerability database results, or exploitability claims are inferred from dependency names alone.

## 12. Frontend–Backend Integration Analysis

`services/api.js` prepends the configured API origin and `/api`; GET/POST JSON requests automatically attach `Authorization: Bearer ...` when a local token exists. Responses are parsed as JSON, non-success statuses become errors with optional `fields`, and components generally render `Toast`. `assetUrl` prefixes the same origin to public attachment paths; ordinary browser links/images fetch those assets without needing authentication.

| Frontend caller | Request contract | Backend match | Assessment |
| --- | --- | --- | --- |
| `Register` | POST `/auth/register`: name, email, password, confirmPassword, role | Register handler validates same keys; returns email/message or fields | IMPLEMENTED contract. Client uses entered email for next page; backend normalizes again. |
| `VerifyEmail` verify/resend | POST `/auth/verify-email`: email/code; POST `/auth/resend-verification`: email | Corresponding handlers | IMPLEMENTED contract; delivery/expiry not runtime-tested. |
| `AuthProvider.login` | POST `/auth/login`: email/password; expects token/user | Login handler returns token/user | IMPLEMENTED contract and local persistence. |
| `AuthProvider` restoration | GET `/user/profile`; expects user | Protected profile handler/publicUser | IMPLEMENTED contract; any failure removes stored token, including network/service failures. |
| `ForgotPassword` | POST `/auth/forgot-password`: email | Matching handler; generic message | IMPLEMENTED contract; may say sent when SMTP disabled. |
| `ResetPassword` | POST `/auth/reset-password`: token/password/confirmPassword | Matching handler | IMPLEMENTED contract; no separate GET token-validation endpoint, but POST validates. |
| Settings `Dashboard` | POST `/auth/change-password`: currentPassword/password/confirmPassword | Matching protected handler | IMPLEMENTED contract; backend validates current credentials. |
| Legacy Admin settings / `AdminInvite` | POST `/admin/invite`: email; POST `/admin/accept-invite`: token | Matching authenticated handlers | IMPLEMENTED contracts; extra Admin role differs from intended role list. |
| `Tournaments` | GET `/tournaments?status=upcoming/past/all` | Matching allowlisted query | IMPLEMENTED; expects `{tournaments:[...]}` and receives same. |
| `useTournament` / details | GET `/tournaments/:id` | Matching detail handler | IMPLEMENTED; `startsAt`, `upcoming`, metadata and assets agree. |
| Brochure/gallery | GET returned `/api/tournament-assets/:id`, using `assetUrl` | Binary public endpoint | IMPLEMENTED type/path contract; not routed through JSON client. |
| `OrganizerAdmin` | POST `/tournaments`: name, venue, ISO startsAt, prizePool, associations, description, attachments with name/mimeType/kind/Base64 data | Matching protected creation handler | IMPLEMENTED keys/response ID; local date converted to UTC; client/server size/count limits align. |
| `TournamentRegistration` | No API request | No matching registration route exists | NOT IMPLEMENTED submission, deliberately inactive. |

No unmatched frontend API endpoint was found. Integration limitations:

1. The Vite development proxy works only in the development server. Production frontend requires `VITE_API_URL` to point at the backend origin. Its SPA catch-all rewrite does not itself proxy `/api`; an unset production base can return frontend HTML instead of API JSON. `api.js` silently converts an unparseable success body to `{}`, potentially leading to missing data/runtime errors rather than a clear configuration error.
2. The login redirect to a tournament survives a normal existing-user login. The link from Login to Register, subsequent verification, and return to Login do not carry that redirect, so a newly registered user loses the original tournament destination.
3. `AuthProvider` removes the session on every failed profile restore; `auth` also reports DB errors as unauthorized. Temporary service failures can therefore look like an expired login.
4. Password/field errors are not uniformly mapped next to inputs; role errors are general only. Busy/error clearing is inconsistent across auth/settings actions.
5. Tournament lists are fetched on filter changes, not by a live time-bound refresh. Registration details recheck client time during render, but a page left idle is not guaranteed to switch status at the start time without another render/refetch. No active registration submission exists to exploit; future server rules are still required.
6. Startup migration and public serializers assume specific schema/date shapes. Static SQL review does not prove that the actual deployed database matches them.

## 13. Testing and Verification Results

### Checks performed in this audit

No application server was launched or imported. No real `.env` was loaded by the audit checks. No database/network verification, email sending, dependency installation, deployment, commit, or push was performed. Production build output was directed to a fresh OS-temporary directory so existing `frontend/dist` and application files were not overwritten.

| Command/check | Result | What it proves / does not prove |
| --- | --- | --- |
| `git status --short` at start | Clean working tree | Baseline for documentation-only change. |
| `git ls-files`; file inventory/search; `git rev-parse --short HEAD` | Inspected tracked source/config inventory; revision `f1fba14` | Scope and source provenance; no live state proof. |
| `node --version`; `npm --version` | `v22.19.0`; `10.9.3` | Local tool versions only. |
| `npm ls --depth=0`; `npm ls --prefix frontend --depth=0`; `npm ls --prefix backend --depth=0` | All completed successfully | Installed top-level dependencies resolved. Not a vulnerability scan or app test. |
| `npm run build --prefix frontend -- --outDir "$auditBuildPath"`, with a fresh `Join-Path ([System.IO.Path]::GetTempPath()) ('gambit-guild-audit-' + [guid]::NewGuid().ToString('N'))` | Exit 0; Vite transformed 1,589 modules and built successfully | VERIFIED WORKING production compilation. Does not test browser interaction, API requests, data, authorization, or deployment. |
| `node --check backend/src/server.js` | Exit 0 | JavaScript syntax only; does not execute initialization/SQL. |
| `node --check backend/src/databaseCa.js` | Exit 0 | JavaScript syntax only. |
| `node --check backend/test/tournaments.integration.js` | Exit 0 | Integration-test syntax only; tests not executed. |
| `node --check frontend/src/services/api.js` | Exit 0 | JavaScript parsing only; Vite handles environment substitution during build. |
| `node --check frontend/vite.config.js` | Exit 0 | Config syntax only. |
| `node --input-type=module -e "..."` importing only `node:assert/strict` and `loadDatabaseCa` | Four assertions passed: configured text, escaped newline normalization, injected file-reader success, injected missing-file failure | VERIFIED WORKING isolated helper branches. Synthetic data and injected reader; no certificate file/environment/database/network used. |
| `git ls-files -- '*.env' '*.pem' '*.key' '*.secret' '*credentials*' '*token*'` | No tracked matching filenames | Filename check only; not proof that source/history is secret-free. Hardcoded seed risk was separately found in source. |

Build warning: Vite reported that the temporary output directory is outside the project root and would not be emptied. This was expected, non-fatal, and avoided emptying existing directories. No compilation error occurred. An initial line-numbered Python inspection hit Windows console encoding error `UnicodeEncodeError` for a rupee symbol; rerunning with UTF-8 output resolved that inspection issue. It was not an application failure.

The one-off helper command was the following (synthetic literals only). It did not become a committed test file. There is no measured statement/branch/test coverage percentage.

```powershell
node --input-type=module -e "import assert from 'node:assert/strict'; import { loadDatabaseCa } from './backend/src/databaseCa.js'; assert.equal(loadDatabaseCa({ envValue: 'sample' }), 'sample'); assert.equal(loadDatabaseCa({ envValue: 'line1' + String.fromCharCode(92) + 'nline2' }), 'line1\nline2'); assert.equal(loadDatabaseCa({ localPath: 'unused', readFile: () => 'fixture certificate' }), 'fixture certificate'); assert.throws(() => loadDatabaseCa({ localPath: 'unused', readFile: () => { throw new Error('missing'); } }), /DB_SSL=true requires/); console.log('PASS: four isolated CA-loader assertions; no environment, database or network access.');"
```

### Existing tests and deliberately skipped execution

Only one repository test file/script was found: `backend/test/tournaments.integration.js`, invoked by `npm run test:integration --prefix backend` (backend `package.json`). It covers organizer login; rejection of Organizer/Admin/old Arbitor signup roles; unauthenticated and Player creation denial; missing-name and invalid-image validation; upcoming/past publishing with PDF/image; public details/attachment response types and non-empty bytes; filter inclusion/exclusion; invalid-filter and missing-record errors; and role enum checks.

**Not run:** it uses real environment-backed DB access, creates/deletes a player and tournaments, signs a JWT with the configured secret, and depends on a running backend whose startup itself mutates schema/accounts. Cleanup in `finally` does not make it non-destructive or suitable for a production audit. The test has no enforced isolated-database guard. Its PDF fixture only has a PDF prefix/trailer, so passing it would prove storage/serving, not valid brochure rendering. The date assertion compares UTC hours rather than complete instants. The player token is constructed directly, so that check would not verify Player login or signup.

Not covered by existing automated tests: successful public-role signup/OTP delivery and verification, OTP expiry/attempt/rate cases, password recovery/change, JWT expiry/revocation, Parent/Chief Arbiter permissions, invitation lifecycle, upload count/size boundaries, browser forms/redirects/responsiveness/accessibility, and Vercel behavior. No frontend test or lint script/configuration was found. No older chat claim or historical test result is used as verification for this audit revision.

## 14. Functional Requirements Coverage

The matrix classifies **implementation**, not deployed success. “None” in a database/backend cell means no relevant implementation found, not that a live database was queried. File/function references complement sections 8–12. All business rows below are runtime-unverified in this audit; only the narrow checks in section 13 receive VERIFIED WORKING status.

| Feature | Status | Frontend evidence | Backend evidence | Database evidence | Missing functionality |
| --- | --- | --- | --- | --- | --- |
| User signup | IMPLEMENTED | `App.jsx:21`, `Register` | `server.js:66`, register | users lookup; pending upsert | End-to-end verification not executed |
| Input validation | PARTIALLY IMPLEMENTED | `Register`, HTML fields, `PasswordField` | Register/tournament/password validation | Types, unique emails, enum/FK constraints | Incomplete password UI constraints, email length/type/format rules, registration validation |
| Duplicate email prevention | IMPLEMENTED | `Register` displays API error | users check → 409 | Unique `users.email`, `pending_registrations.email` | Concurrent verify errors use generic 500; no race test |
| Organizer public registration restriction | IMPLEMENTED | `roles`, `App.jsx:13` | `allowedRoles`, line 18 | Pending enum excludes Organizer | Live enforcement untested |
| Email OTP verification | IMPLEMENTED | `VerifyEmail` | verify handler, transaction | Hashed code and pending→user promotion | Delivery/verification untested |
| OTP expiry and invalid attempts | IMPLEMENTED | Numeric entry and error toast | 15-minute expiry, five-attempt check | Expiry/attempt columns | Clock consistency and concurrency not tested; throttle bypass risk |
| OTP resend | IMPLEMENTED | `VerifyEmail.resend` | One-minute cooldown and new code | Pending state updated | Register bypasses cooldown; no global throttling |
| User login | IMPLEMENTED | `Login`, `AuthProvider.login` | bcrypt + JWT response | User lookup | No explicit verified-row condition or request limiter |
| User logout | IMPLEMENTED | `AuthProvider.logout`, `SiteLayout` | No logout route needed for local removal | None | Server revocation absent; existing tokens still valid |
| JWT authentication | IMPLEMENTED | API bearer header, hydration | `signUser`, `auth` | User reloaded per request | Revocation/refresh absent; runtime untested |
| Role-based authorization | IMPLEMENTED | Role nav/page conditions | `organizerOnly`, `adminOnly`, invite identity | Single role enum | General role lifecycle and domain workflows absent |
| Forgot-password workflow | IMPLEMENTED | `ForgotPassword` | Generic response + token/mail | Reset token insert/invalidation | SMTP delivery not proven |
| Password-reset link/token validation | IMPLEMENTED | `ResetPassword` route/token POST | Hash/unused/expiry lookup + password update | Reset hash/expiry/used columns | Atomic consumption and session invalidation absent |
| Change password | IMPLEMENTED | Settings `Dashboard` | Current bcrypt check + new hash | Users update | Session invalidation absent |
| Profile viewing | IMPLEMENTED | Settings overview; context hydration | GET profile, `publicUser` | users selection | Runtime untested |
| Profile management/editing | PARTIALLY IMPLEMENTED | Password only; profile read-only | Password update only | No profile update query | Name/email editing and associated verification |
| Upcoming tournament display | IMPLEMENTED | `Tournaments` default filter | GET list upcoming predicate | starts_at compared with UTC time | No browser/API execution here |
| Past tournament display | IMPLEMENTED | Past filter | GET list past predicate | Existing event rows retained | Past means start passed, not event ended |
| Tournament filtering | IMPLEMENTED | Upcoming/past/all buttons | Allowlist and SQL predicates | Start index | Search/pagination not supplied |
| Tournament details | IMPLEMENTED | `TournamentDetails`, `useTournament` | GET by ID, 404 | Tournament SELECT | Runtime data unverified |
| Tournament brochures | IMPLEMENTED | Detail brochure link | Asset metadata/binary GET | BROCHURE BLOB | Rendering/full-file validity not verified |
| Tournament images | IMPLEMENTED | Detail gallery, organizer attachment selection | Validated image storage/public GET | IMAGE BLOB | Browser display unverified |
| Player registration form | IMPLEMENTED | `TournamentRegistration`: all requested fields | No submission route | None | Form is intentionally non-submitting |
| Registration submission/storage | NOT IMPLEMENTED | Disabled Register; preventDefault | None | No registration table | Whole operational entry workflow |
| Website account prerequisite for form | IMPLEMENTED | `ProtectedRoute`, `TournamentRegistration` | No entry POST exists | User fetched through profile auth | Server eligibility must be added with submission |
| Prevent form access for past events | IMPLEMENTED | Hide Register now; redirect in registration | List/detail report upcoming flag | UTC event start | Backend submission enforcement absent because no submission API |
| Organizer creation interface | IMPLEMENTED | `OrganizerAdmin` add form | POST tournaments | Transactional insert | No edit/cancel lifecycle |
| Tournament detail validation | IMPLEMENTED | Required/type/length controls | Text/date/year/asset checks | Required/typed columns | No structured prize amount or uniqueness rule required/implemented |
| Tournament database persistence | IMPLEMENTED | POST then detail redirect | Tournament/assets transaction | Two schema tables + FK | Live inserts deliberately untested |
| Historical tournament records | PARTIALLY IMPLEMENTED | Past listing/details | Past SELECT | Stored metadata/assets | Results/participants/versioned history absent |
| Player role operations | PARTIALLY IMPLEMENTED | Account/settings + registration form | Shared authenticated APIs | PLAYER enum | Operational tournament registration/history |
| Parent role operations | PARTIALLY IMPLEMENTED | Signup/settings | Shared authenticated APIs | PARENT enum | Child links and parent-specific operations |
| Chief Arbiter role operations | PARTIALLY IMPLEMENTED | Signup/settings with spelling mismatch | Shared authenticated APIs | CHIEF_ARBITOR enum/migration | Assignments/officiating; naming alignment |
| Organizer role operations | IMPLEMENTED | Admin options + publish form | Organizer guard + seed | ORGANIZER enum/creator FK | Multi-organizer provisioning/general lifecycle absent |
| Home after login | IMPLEMENTED | `Login` defaults `/`; Home route | Login response enables navigation | None | Internal redirect intentionally takes precedence |
| Home navigation | IMPLEMENTED | `SiteLayout` NavLink | None needed | None | Nested brand-link markup issue |
| Tournaments navigation | IMPLEMENTED | `SiteLayout` NavLink | Public tournament routes | Tournament tables | Runtime navigation untested |
| About Us page | IMPLEMENTED | `About`, `/about` | None needed | None | Static page only |
| Settings page | IMPLEMENTED | `/settings`, `Dashboard` | Profile/password handlers | Users read/update | Profile fields not editable |
| Responsive design | IMPLEMENTED | `styles.css` media queries/grids | None needed | None | Real viewport and accessibility verification |
| Form errors/user feedback | PARTIALLY IMPLEMENTED | `Toast`, field errors, native checks | JSON errors, some `fields` | SQL errors hidden from response | Inconsistent busy/error clearing; SMTP success ambiguity |
| Loading states | IMPLEMENTED | ProtectedRoute, tournament fetches, selected submit busy states | Async handlers | None specific | Not uniform across all mutating actions |
| Aiven-hosted database operation | UNCERTAIN | API-dependent screens | Configurable mysql2 + TLS | Live schema not inspected | Provider/connectivity/state proof |
| Brevo SMTP operation | UNCERTAIN | OTP/recovery success messages | Generic Nodemailer transport | Mail tokens are defined, not delivery records | Provider/delivery configuration proof |
| Vercel operation | UNCERTAIN | SPA rewrite/build | Export/VERCEL branch | External DB required | Actual deployment and smoke test |

## 15. Completion Assessment

### Method

Completion is estimated qualitatively from the explicit requirement paths and gaps in section 14, **not** from code line counts, previous conversational claims, automated code coverage, or live test coverage. “Substantial” means most named paths have meaningful code; “partial” means major lifecycle steps remain; “form only” means entry capture UI without operational processing. No precise percentage or weighted overall numerical score is supportable: module weights, broader chess-management acceptance criteria, and live behavior are not established.

| Module | Estimated completion | Evidence and justification |
| --- | --- | --- |
| Frontend | Substantial for the current discovery/publishing milestone | Requested navigation/auth/detail/create pages and passive entry form exist; browser verification, profile editing and role-specific workflows missing. Build passes only. |
| Backend | Substantial for auth and publishing; partial for a full management system | Fifteen routes with guards and SQL; no player-entry API, lifecycle management, robust operational boundaries or isolated runtime tests. |
| Database integration | Substantial source foundation; operational status UNCERTAIN | Six table definitions, driver/pool, SQL/transactions/role migration; live schema and configuration uninspected; entry/payment entities absent. |
| Authentication | Substantial implementation; runtime-unverified | Signup/OTP/login/recovery/change/profile present; delivery, race resistance, throttling and session revocation incomplete. |
| Role management | Partial | Three public roles, organizer guard/seed; fifth legacy Admin role; no general provisioning/revocation or Parent/Chief Arbiter workflows. |
| Tournament management | Partial overall; substantial discovery/create scope | Public lists/details/filter/assets and organizer create exist; entry management, updates, results and completion lifecycle absent. |
| Player registration | Form only | All requested inputs and UI guards; no submission, confirmation, persistence or backend eligibility rules. |
| Organizer functionality | Substantial for add-and-publish only | Validated authenticated event/asset creation exists; account lifecycle, edit/cancel and participant management absent. |
| Security | Partial; production readiness not established | bcrypt, bearer verification, SQL placeholders, role guards, token hashes, optional verified TLS; material seed/throttling/revocation/concurrency/operational gaps remain. |
| Overall project | Working-code foundation for a limited milestone; incomplete as a full tournament management system | Successful compile/helper checks establish only narrow local behavior. Operational registration is missing and all business workflows remain unverified during this audit. |

These estimates are **requirement-evidence assessments**, not measured code-coverage percentages. They should be revised after isolated integration tests and explicit acceptance criteria are available.

## 16. Critical Issues and Technical Debt

1. **Operational feature blocker:** entry submission/storage is wholly absent. Payment and identity fields must not be described as a working registration system merely because they render.
2. **Privileged provisioning risks:** address S1/S2 before claiming production readiness. Source-known initial credential fallback and startup role re-granting need a deliberate provisioning/revocation design.
3. **Authentication resilience:** rate-limit relevant public requests, prevent signup-based cooldown/attempt resets from undermining intended abuse controls, and invalidate sessions after security-sensitive changes. See S3/S4.
4. **One-use token correctness:** make reset and invitation consumption atomic and define OTP verification concurrency semantics. Current transactions only cover user insert/pending delete and tournament/assets, not every security-sensitive sequence.
5. **Unsafe verification harness:** current integration script targets whichever database the environment supplies and mutates it. It should not be the default audit/production smoke-test mechanism. There is no CI or isolated DB guard.
6. **Deployment and schema coupling:** server import performs DDL and seed writes. No versioned migrations/coordination, Node engine pin, backend hosted configuration proof, or health check independent of initialization.
7. **Role/domain mismatch:** extra Admin privileges are separate from Organizer; Chief Arbiter spelling differs; Parent/Chief Arbiter are mostly labels. Accepting an Admin invitation replaces rather than augments an Organizer role, removing tournament creation until startup may re-grant the fixed organizer account.
8. **Integration/UI debt:** production API-base misconfiguration can return HTML; client removes sessions on service failures; signup loses tournament redirects; branding nests anchors; feedback/password constraints are inconsistent.
9. **Maintainability/operational debt:** inline backend handlers, long one-line components/CSS, no API schema, pagination, audit log, delivery queue, automated expiration cleanup, explicit token timezone policy, or documented backups. These are scope/maintenance risks, not claims that each omission is an exploitable vulnerability.

## 17. Recommended Next Development Priorities

These are recommendations only; no fixes were made.

1. **Establish an isolated verification environment.** Separate test database/SMTP sink and explicit safety guard; prevent app-import migrations during read-only tests. Cover successful/failed signup, OTP limits/expiry, password flows, all role denials, atomic token use, and tournament upload boundaries. Add browser tests for navigation and key forms.
2. **Harden organizer provisioning and authentication.** Remove the source-known fallback from deployment provisioning, make role changes revocable, introduce request throttling and JWT invalidation, and make one-use token handling atomic. Validate SMTP readiness and return accurate delivery/acceptance feedback.
3. **Implement registration deliberately when the passive milestone ends.** Design user/tournament entry records and duplicate/deadline rules; add authenticated Player-only submission; validate server-side; provide confirmation/history. Define private Aadhaar storage/access/retention and payment review semantics before collecting real documents/payment references.
4. **Reconcile role requirements.** Standardize Chief Arbiter spelling; decide whether Admin is required and how it relates to Organizer; define Parent-child and Chief Arbiter workflows before adding cosmetic dashboards.
5. **Make deployment/schema lifecycle explicit.** Versioned migrations, least-privilege runtime DB access, startup coordination, clock policy, production API/CORS configuration checks, independent liveness/readiness, and non-mutating hosted smoke checks.
6. **Complete organizer lifecycle and UI quality as required.** Event edit/cancel/participant management, pagination, profile editing, consistent feedback, safe restore failure handling, redirect preservation, valid link markup, responsive/accessibility testing, and documentation of event-start versus event-completed semantics.

## 18. Software Engineering Documentation Readiness

| Artifact | Current evidence | Readiness and next documentation step |
| --- | --- | --- |
| Project overview/setup | `README.md`, manifests, environment templates | Basic local/two-project deployment instructions exist. Add verified setup/deployment acceptance checks without embedding credentials. |
| Software requirements / use cases | Inferred from routes and this audit; no formal SRS found | Partial. Write actor-specific accepted scope and explicitly distinguish passive registration from operational entry processing. |
| Architecture/design description | React/Express split and schema in source; this report | Ready for an as-built component/sequence description. Do not document controllers/services/ORM that do not exist. |
| ER diagram / data dictionary | Six schema tables with explicit keys; section 10 | Ready for source-schema diagram; mark live schema unverified and registration/payment entities as proposed only. |
| API specification | Fifteen inline routes; sections 9/12 | Ready for an as-built API contract. No OpenAPI/specification file currently present. Include legacy Admin routes and real expiry units. |
| UI/user manual | Pages/forms exist; no screenshots/browser verification here | Partial. Document navigation and passive form honestly; collect verified screenshots later in a safe environment. |
| Test plan/results | One integration script; safe checks in section 13 | Limited. Existing test source is not a current passed run; no quantitative coverage or end-to-end result is available from this audit. |
| Security/operations guide | Controls and risks identified; no runbook found | Incomplete. Add provisioning/revocation, secret handling, DB migrations/backups, delivery failures and incident/session invalidation procedures. |
| Deployment/maintenance guide | Frontend rewrite, backend export branch, README | Partial. Actual hosted configuration, domains, SMTP provider and DB schema require separate authorized verification. |
| Academic/project completion claims | Source evidence available in this report | Suitable for documenting an auth/discovery/publishing foundation. Insufficient to claim complete tournament management, working payment handling, finished Parent/Chief Arbiter modules, or production-verified registration. |

**Final assessment:** code supports account/authentication flows and tournament discovery/organizer publishing; compilation and a small isolated helper were verified. Profile editing, robust role/session lifecycle, and several operational controls are incomplete. Player-entry submission/storage, payment verification, private identity-document handling, and role-specific chess workflows are missing. Prioritize safe test isolation and authentication/provisioning issues, then implement operational registration against explicit acceptance criteria. Live Aiven/Brevo/Vercel behavior remains unverified.
