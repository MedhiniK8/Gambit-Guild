# Gambit Guild — Comprehensive Security Audit

Audit date: **2 December 2026, Asia/Calcutta**. Tracked revision: **`f1fba14`**.

Scope: static analysis of current application source, schema, manifests, lockfiles, deployment templates, and tests; isolated security checks using synthetic data; read-only npm advisory queries. No application server was imported/launched, production database was contacted, real account was accessed, email was sent, destructive test was executed, package was installed/upgraded, or deployment was performed. Only this report was created. The existing implementation audit was preserved.

Evidence uses repository-relative `path:line` and function/handler names. Actual credential values, real tokens and personal data are omitted. Environment secret files and Git history were not inspected. Aiven, Brevo, Vercel dashboard settings and live HTTP headers remain unverified.

## 1. Executive Summary

**Gambit Guild has meaningful security controls, but should not be declared production-ready from the evidence available.**

Implemented controls include bcrypt cost-12 password hashing, signed/expiring bearer JWTs, authenticated-user database lookup, exact backend Organizer/Admin guards, a public signup role allowlist, cryptographic OTP/recovery-token generation, stored token hashes, parameterized SQL, transactions for selected writes, bounded tournament uploads, and optional CA-verified MySQL TLS.

Confirmed source-level weaknesses include a source-known fallback privileged seed credential, repeated startup privilege grants, missing application request throttling, no JWT revocation after logout/password changes, non-atomic one-use token consumption, incomplete input validation, account enumeration, and raw exception logging. Isolated checks additionally confirmed a login redirect bypass with the installed router and mock browser history, bcrypt's 72-byte truncation with overlength passwords accepted by application validation, and malformed JSON errors retaining submitted secrets for the application's raw logger.

**No confirmed IDOR was found in the existing endpoints.** Private profile/password queries use authenticated identity; tournament/asset reads are intentionally public; no player-registration retrieval/update API exists. Sequential public IDs are not themselves vulnerabilities. This is a bounded conclusion about current source, not a guarantee for missing/future endpoints or a live penetration-test result.

Dependency advisory checks completed and reported these **vulnerable package entries**, not independent exploit counts:

| Lockfile scope | Critical | High | Moderate | Total entries |
| --- | --- | --- | --- | --- |
| Root development tooling | 2 | 0 | 0 | 2 |
| Frontend | 0 | 2 | 1 | 3 |
| Backend | 0 | 2 | 1 | 3 |

The root critical entries are the same shell-quoting advisory propagated through a development dependency. They do not establish critical remote execution in the web application. The backend `body-parser` advisory is a high-priority production-path concern because `express.json` runs before authentication. Exploit attempts were not performed. Package-specific reachability is assessed in section 13.

Immediate priorities: secure Organizer provisioning and revoke source-known initial credentials where applicable; update the affected request parser and other dependencies through reviewed upgrades; add abuse controls; implement session invalidation and atomic recovery; redact error logging; fix redirect validation. No security-completion percentage is supportable.

### Evidence and severity convention

- **Confirmed—source:** the weakness/control is directly supported by current code. Deployed exploitability can still have stated prerequisites.
- **Verified—isolated:** executed checks used installed libraries/extracted source with synthetic values and mocks. They are not end-to-end HTTP/database tests.
- **Advisory confirmed:** lockfile and installed version match a published affected range. Affected-version presence does not prove that every vulnerable optional feature is reachable.
- **Conditional/unverified:** depends on configuration, concurrency, log access, hosting, or a code path not exercised safely.
- Severity is an application-context prioritization, not a CVSS calculation. Critical is reserved for supported critical application exposure; no such exposure was confirmed. Registry severity is recorded separately.

## 2. Security Architecture Overview

### Actual architecture

| Layer | Implementation | Security boundary |
| --- | --- | --- |
| Browser | React 18, React Router 6, Vite, `AuthProvider`, JSON API client | Frontend controls are editable by the user and cannot authorize backend work. JWT is in localStorage. |
| API | Express 4, inline handlers in `backend/src/server.js` | Parses JSON globally, waits for DB initialization, authenticates protected routes, enforces exact role guards. |
| Identity | bcryptjs + jsonwebtoken + Node crypto | Passwords are hashed; JWT authenticates a user ID; DB role is reloaded rather than trusted from client state. |
| Persistence | mysql2 promise pool and six schema tables | Parameterized queries, FK/unique constraints, selected transactions; no ORM or separate data-access layer. |
| Mail | Generic Nodemailer SMTP transport | Transmits OTP/recovery/invitation messages. Brevo is intended, not proved by source/configuration inspected here. |
| Hosting | Frontend SPA rewrite, backend default export and `VERCEL` branch | Actual HTTPS, headers, environment isolation and deployed versions are unknown. |

Relevant files: `frontend/src/main.jsx:8`; `context/AuthContext.jsx:5`; `services/api.js:1`; `App.jsx:33`; `pages/Tournaments.jsx`; `backend/src/server.js`; `backend/src/databaseCa.js`; `backend/schema.sql`; package manifests/lockfiles; `frontend/vercel.json`; environment key templates and `.gitignore`.

Stored roles are `PLAYER`, `PARENT`, `CHIEF_ARBITOR`, `ORGANIZER`, and legacy `ADMIN` (`schema.sql:6`). Public signup permits only the first three (`server.js:18`). The intended Chief **Arbiter** is spelled Chief **Arbitor** in code; Admin is an additional role outside the intended four-role model. A single enum value is stored per user, not multiple role memberships.

### Safe verification performed

| Check / command | Result | Limits |
| --- | --- | --- |
| `git status --short`, `git rev-parse --short HEAD`, tracked/source inventory | Revision established; existing implementation report was already untracked under `docs/` | Baseline preserved; not a live deployment inventory. |
| `node --check backend/src/server.js`, `backend/src/databaseCa.js`, `backend/test/tournaments.integration.js` | PASS: parsing | Does not execute app startup, queries or tests. |
| `@' … '@ \| node --input-type=module -`, isolated authentication/helper/library checks | PASS: 17 named check groups | Extracted actual helper/middleware definitions in a Node VM, mocked DB, installed JWT/bcrypt/router; no HTTP server or production secrets. Details below. |
| Separate `@' … '@ \| node --input-type=module -`, finite malformed-JSON parser check | PASS: synthetic secret remained in parser error and its inspected representation | Installed Express parser with in-memory `Readable`; no actual secret, HTTP listener, or log write. |
| Lockfile/installed-version comparison using Python JSON reads | PASS for all 11 selected security-relevant packages | Version match only, not exploit verification. |
| Three `npm audit` queries, section 13 | Completed: each returned advisory findings and npm exit 1 | Read-only package/version queries; no `audit fix`, package installation, scripts, database or SMTP use. |
| Tracked sensitive-filename scan; limited existing frontend build-marker scan | No tracked matching environment/private-key files; no checked secret markers in generated frontend files | Not an exhaustive secret scan; hardcoded seed in backend source was independently found. No Git history audit. |

Isolated checks verified: HS256 signing/seven-day lifetime; rejection of missing, malformed, modified, expired, wrong-key and unsigned tokens before mock DB access; signed-subject identity scoping despite conflicting body/URL fields; acceptance of a mock unverified row; exact five-role guard behavior; public signup allowlist; public-user field projection; recovery-token/hash format; email/password upper-bound gaps; cost-12 bcrypt correct/incorrect comparison; overlength bcrypt truncation; and external redirect fallback with a mocked window. A further parser check verified the loggable malformed-body issue.

The VM evaluated only extracted `auth`, `adminOnly`, `organizerOnly`, `signUser` and small helper definitions from `server.js`; it did not import/execute `initializeDatabase`. No real key/token/password was printed. A fake history implementation captured navigation rather than opening a browser. These results confirm specific logic, not complete route registration, SQL, browser or hosting behavior.

**Not run:** `npm run test:integration --prefix backend`. `backend/test/tournaments.integration.js:10,19,26,36,60` connects using configured DB credentials, uses a configured signing secret, publishes records and deletes fixtures. It has no isolated-environment safety guard. Importing the app would also execute DDL/seed writes (`server.js:268`). Production access was not authorized. No brute force, concurrent token race, malformed compressed-body exploit, or long-input DoS was attempted.

## 3. Authentication Security

### Password handling

- Register, reset, change and initial organizer provisioning use `bcrypt.hash(...,12)`; login/change use `bcrypt.compare` (`server.js:83,113,128,133–134,261`). Isolated tests confirmed cost-12 positive/negative comparisons. Salting is handled by bcrypt.
- Database password columns store hashes. `publicUser` projects only ID/name/email/role/verification status (`server.js:33`), and the isolated projection check excluded a supplied hash property. Login intentionally returns a JWT; normal API responses do not return password hashes or OTP/recovery secrets.
- Passwords are submitted as JSON for processing. They are not encrypted by the application separately from TLS. Secure transport depends on an HTTPS API origin/hosting; localhost development uses HTTP. That is not evidence that production traffic is plaintext.
- Validation checks only JavaScript string length ≥8. It does not restrict type before coercion, maximum size, or bcrypt's 72-byte input boundary. **GG-08:** two accepted strings with the same first 72 bytes were equivalent under bcrypt in a synthetic test. Correct this with explicit byte-aware validation or a reviewed migration to an algorithm/strategy that safely supports longer passwords. Do not silently change existing-hash semantics.
- Password visibility toggling is a normal user convenience. `PasswordField` lacks native `required`/`minLength`, but backend minimum/matching validation still exists; client validation is not the security boundary.

### JWT creation and verification

`signUser` signs `{sub:user.id}` with `JWT_SECRET` and `expiresIn:'7d'` (`server.js:44`). The installed library defaults to **HS256**, confirmed in an isolated check. `auth` uses `jwt.verify` then selects the user by signed subject (`server.js:46–57`). Signature and expiry are validated; the isolated middleware checks rejected malformed/modified/expired/wrong-key/unsigned input. There is no demonstrated unsigned-token or algorithm-confusion bypass.

No issuer/audience or explicit algorithm allowlist is configured. With a symmetric key, the installed verifier selects supported HMAC algorithms; this is a hardening gap, not evidence that `alg:none` is accepted. Secret presence is required (`server.js:219`), but strength/rotation policy is not validated or documented in code. Actual secret value/entropy was not inspected.

JWT payload contains an ID and library timing claims, not a password or role. A JWT is signed, not encrypted; readable IDs are not authentication credentials. Roles come from the current DB row, so editing browser role state does not change API privileges. A deleted/nonexistent account is rejected by the lookup; a demoted user's new DB role governs role guards.

**GG-04:** logout removes localStorage/context only (`AuthContext.jsx:9`). There is no server logout/revocation, token version, denylist, password-change cutoff, or refresh/revocation system. Reset/change updates the hash without invalidating existing JWTs. Possession of a previously issued token remains sufficient until its seven-day expiry, including for an Organizer whose DB role is unchanged. This is consistent with purely stateless logout but insufficient for revocation after compromise. Test token invalidation later in an isolated environment after defining session policy.

**GG-13:** `auth` and login do not require `email_verified_at`; the mock unverified row was accepted. Normal OTP verification creates verified users, so this is not a proven public-signup OTP bypass. It becomes relevant for manually provisioned, migrated, corrupted or otherwise unverified rows.

### Recovery and password changes

- Forgot-password generates 32 random bytes, stores SHA-256, sets 30-minute expiry, and marks earlier unused reset tokens used (`server.js:117–121`). Reset checks hash, unused status and expiry (`124–129`). Tokens are not sequential IDs.
- Sequential reset reuse is blocked by `used_at`; **concurrent reuse is not atomically prevented**. SELECT, password update and token-consume update are separate operations without a transaction/conditional claim. A partial failure can also leave a changed password with an unconsumed token. **GG-05** requires transactional/conditional consumption; no race was executed.
- Change-password requires the existing password and uses authenticated user ID (`131–134`). It does not accept a target user ID. Current password confirmation is correctly implemented, but token revocation remains missing.
- Recovery URLs carry bearer secrets in the path. Frontend reads the route token and POSTs it; do not publish/capture real URLs in logs/screenshots. Host access logs, browser history, link scanners and referrer policy were not verified. No actual token disclosure to an external website was observed.

## 4. Authorization and RBAC

### Protected endpoint matrix

ALLOWED means the role passes the endpoint's role gate, **subject to valid authentication and additional requirements** such as current password or matching invitation. It does not mean every request succeeds. All protected endpoints deny anonymous requests through `auth`.

| Endpoint | Player | Parent | Chief Arbiter | Organizer | Enforcement location |
| --- | --- | --- | --- | --- | --- |
| GET `/api/user/profile` | ALLOWED | ALLOWED | ALLOWED | ALLOWED | `server.js:137`, `auth`, self projection |
| POST `/api/auth/change-password` | ALLOWED | ALLOWED | ALLOWED | ALLOWED | `server.js:131`, `auth`; current-password check; self ID |
| POST `/api/tournaments` | DENIED | DENIED | DENIED | ALLOWED | `server.js:170`, `auth` then `organizerOnly`; exact role |
| POST `/api/admin/invite` | DENIED | DENIED | DENIED | DENIED | `server.js:203`, `auth` then `adminOnly`; legacy Admin only |
| POST `/api/admin/accept-invite` | ALLOWED | ALLOWED | ALLOWED | ALLOWED | `server.js:210`; `auth`, valid/unused/unexpired token and invited-email equality |

Legacy Admin passes profile/password/invite creation and matching-invitation acceptance but **fails** Organizer-only publishing. No current code seeds an initial Admin. Accepting an Admin invitation replaces the user's single role, rather than adding an independent permission. There is no general profile-update or role-update endpoint.

Public routes: health; register/verify/resend/login/forgot/reset; tournament list/detail; asset reads. Credential/OTP/recovery routes require their corresponding proof rather than a pre-existing bearer JWT. Public registration explicitly rejects Organizer/Admin/old Arbitor role values before DB writes (`allowedRoles`, register lines 71–79). The pending enum also excludes privileged roles. Caller-supplied extra `role`/`userId` fields are not copied into arbitrary protected DB fields; no mass assignment was found.

`ProtectedRoute` is only a login/UX check. `OrganizerAdmin` and Player entry forms also check role client-side. Direct requests to publishing still hit the backend exact-role guard, verified across all five stored roles in isolation. Public read APIs are deliberately public, not a backend role bypass.

### Privileged provisioning

**GG-01:** `initializeDatabase` has a hardcoded fallback seed password (`server.js:261`, also test line 19). The actual literal is redacted from this report. On first creation without an override, a known credential provisions a privileged account. Existing deployments may have changed the password or overridden the seed; that was not checked.

**GG-02:** on every initialization, an existing fixed-email account is forced to Organizer and its verification timestamp is filled if absent (`server.js:263`), while its password is preserved. Revocation/demotion is undone. A pre-existing account controlled by an unintended person would be promoted if it collides with that fixed identity. **This is not a claim that an ordinary user can first register that account through the current startup-gated signup route:** initialization seeds it before normal request handling. Exploitation requires an applicable pre-existing/migrated account, continued access after demotion, or active default credential.

Recommended design: explicit one-time, authorized bootstrap/provisioning with strong secret input; revocable privileges; no implicit role re-grant on ordinary startup; auditable role changes. Do not replace the source fallback with a different committed credential.

## 5. IDOR Assessment

**Result: no confirmed current IDOR/BOLA was found by source review.** Live cross-account requests were not made. The following inventory covers the actual identifier-bearing paths rather than assuming that unimplemented player/parent APIs exist.

| Resource / endpoint | Identifier and trust source | Object-level checks | Result / remaining limit |
| --- | --- | --- | --- |
| Current profile, GET `/api/user/profile` | `sub` from verified JWT | `auth` selects `users WHERE id=?`; response uses `req.user` | Self-scoped. No `/users/:userId` read route. Conflicting body/URL IDs did not alter the mock auth query. |
| Current password, POST change-password | `req.user.id` plus old password | SELECT/UPDATE same authenticated ID; bcrypt confirmation | No caller-selected target account. No confirmed IDOR. |
| Password reset | Random token → reset row → `reset.user_id` | Valid hash, expiry, unused row; no trusted client `userId` | Capability-protected, not guessable-ID authorization. Atomic-reuse risk is GG-05, not IDOR. |
| Admin invitation acceptance | Random invitation token plus authenticated email | Valid/unexpired/unaccepted row and `invite.invited_email === req.user.email` | Guessing an invitation row ID does not grant access. Concurrent consumption risk remains. |
| Admin invitation creation | Client email for an existing target | Admin gate intentionally authorizes choosing another user | Privileged delegated operation, not self-only profile edit. Target verification condition is incomplete. |
| Tournament detail, GET `/api/tournaments/:id` | Sequential public tournament ID | No ownership guard; published metadata is intentionally public | Not IDOR under the current public-read requirement. Includes event metadata and public asset references, not player documents. |
| Asset, GET `/api/tournament-assets/:id` | Sequential asset ID | No ownership guard; all current assets are public brochures/images | Not current IDOR. Must not reuse unchanged for private Aadhaar/payment documents. |
| Tournament creation | No existing object ID required; creator from `req.user.id` | Exact Organizer gate; creator is not client-controlled | No cross-organizer update/delete operation exists to assess. Role-only check is sufficient for this create operation's present policy. |
| Player registrations / child accounts / arbiter assignments | No implemented identifier-bearing APIs or tables | Not applicable | No conclusion that absent APIs are protected; no current read/modify path to exploit. |

No backend use of client `playerId`, `parentId`, `organizerId` or `registrationId` as a private-resource authorization substitute was found. Unknown `userId` fields are not used to scope profile/password queries. There is no tournament update/delete endpoint where a missing owner predicate could currently create a cross-organizer write flaw.

Future owner/participant-specific endpoints need object-level policy in addition to a role gate. Verify them using two authorized test users and test organizers; include guessed IDs, another account's IDs, absent IDs and conflicting body/token IDs. Do not substitute UUIDs for authorization. This distinction follows [OWASP API1:2023 BOLA guidance](https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/).

## 6. Input Validation Assessment

| Input surface | Existing backend controls before relevant writes | Gaps / impact / finding |
| --- | --- | --- |
| Signup name | String coercion, trim, length 2–100 | Non-string values can become accepted text such as an object string. Data-quality/schema gap; GG-09. |
| Email: signup/invite | Trim/lowercase, simple non-whitespace/single-`@` regex | No explicit ≤255 bound, robust single-mailbox parser, or original-type check. Regex allows some address-parser syntax. DB can reject overlength values later. GG-09; Nodemailer findings do not prove a reachable recipient exploit. |
| Email: login/forgot/resend/verify | Normalization; lookup via placeholders | No email syntax/length/type schema on these paths. Lookup generally returns no row for invalid values; parameterization is still present. |
| Passwords and confirmations | String coercion, ≥8 on create/reset/change; matching confirmation; current password comparison | No byte-aware bcrypt maximum or request-specific upper bound; type coercion. GG-08/GG-09. Login has no dummy hash on nonexistent user; timing untested. |
| OTP | String trim, SHA-256 compare; stored expiry/attempt count | No exact six-digit format/type check; constant-time hash comparison not used. No timing exploit confirmed. Attempt update is not an atomic attempt claim and continues even after lockout. GG-03/GG-09. |
| Reset/invitation token | String conversion and hash; unused/expiry checks | No exact 64-hex format/type/length check beyond global body size. No mass assignment, but reject malformed types early. GG-05/GG-09. |
| Tournament required text | Actual strings only; trim; name ≤200, venue ≤300, associations ≤500; nonempty | Stronger than auth coercion. Whitespace-only strings rejected. Unexpected extra fields not saved. |
| Tournament optional text | Description ≤5,000; prize pool ≤100 | Prize pool is intentionally free text; not a trusted payment amount. No numerical financial operation can be inferred. |
| Tournament date/time | Finite parsed date; UTC year 1900–2100 | No strict ISO/calendar schema; JavaScript normalization can accept inputs a strict validator would reject. Allowing historical dates is necessary for current past-event creation, not a security bypass by itself. |
| Attachments | Array/count/kind/name/Base64/MIME/signature checks; one brochure/three images; per-file and 3 MB total limits | Prefix signatures do not prove a fully valid/benign PDF/image. Null/invalid-kind entries are explicitly rejected; overall 5 MB JSON bound remains. No file-path writes or user-supplied remote download URL. |
| URL IDs | Bound as SQL parameters | No positive-integer/canonical range validation. Invalid strings can cause coercion/404/500 depending DB behavior; not SQL injection or IDOR merely because numeric validation is absent. |
| List query `status` | Allowlist: upcoming/past/all; branch-selected SQL fragments | Unknown nonempty values rejected with 400. No search/order fragment is directly supplied by caller. No pagination controls. |
| Authorization header | `Bearer ` prefix; JWT signature/expiry; DB lookup | Claims are not treated as trusted without verification. Explicit algorithm/issuer/audience/claim-shape constraints could harden it. No invalid-token acceptance found. |
| JSON body | Express JSON parser, 5 MB limit | No common request schema/unknown-field rejection; malformed JSON 400 becomes generic application 500; raw error can contain body. GG-07/GG-09. |
| Profile update / player entry | No backend routes | Client required/type/rating/amount checks on passive entry form do not count as backend validation. No current data is submitted/stored. |

**SQL injection:** inspected user-controlled values are parameterized. Dynamic identifiers are constrained startup constants/sanitized DB name; status/ordering fragments are fixed branches. No confirmed SQL injection was found. Parameterization does not replace input validation or authorization.

**Mass assignment:** explicit variable selection and SQL column lists prevent arbitrary body keys from updating roles/owners. Asset objects are spread into temporary memory but SQL inserts only named fields. This is not evidence of mass assignment.

**XSS/special characters:** normal React text rendering escapes names/descriptions/errors. No `dangerouslySetInnerHTML`, eval-like execution or DOM HTML sink was found in app source. An apostrophe in an event/name is not inherently malicious and should remain safely supported. Public PDFs are untrusted documents, not sanitized React HTML; full document safety was not tested.

## 7. Sensitive Data Exposure Assessment

| Surface | Evidence | Exposure conclusion |
| --- | --- | --- |
| User API output | `publicUser`, `server.js:33`; profile/login routes | Limited to ID/name/email/role/verification status for own authenticated account. Hashes excluded; isolated check passed. Not a public list of users. |
| Internal user queries | `SELECT * FROM users` at login; targeted hash reads at change-password | Reads hashes internally for comparison but does not serialize whole rows. Query existence alone is not an exposure. |
| Credential in tracked source | `initializeDatabase`, `server.js:261`; test line 19 | **Confirmed source exposure, GG-01.** Literal omitted; active deployed credential unknown. Source remains sensitive even when `.env` is ignored. |
| Error responses | Generic global 500; auth 401; explicit validation errors | No raw SQL/stack response in current handler. Incorrect 500 classification and account-existence messages remain. |
| Raw server exception logger | `server.js:216`, `console.error(error)` | **Verified conditional log exposure, GG-07.** Installed JSON parser puts raw malformed body in `error.body`; standard error inspection includes it, including a synthetic password. Real production log access/retention not inspected. |
| Other logs | Missing-mail log at `35–38`; startup failure log at `271–273` | Missing-mail log includes recipient address and subject, not the OTP/link. Raw SMTP/DB errors can include operational details; exact live contents unknown. |
| Browser storage | `AuthContext.jsx:7–9` | JWT in localStorage; exposed to same-origin script execution or local profile compromise. **GG-11 conditional**, not evidence of an existing XSS or public token endpoint. No app sessionStorage or password persistence found. |
| JWT payload | `signUser` | ID/issued/expiry claims, no password/hash/secret/role. Signature is not encryption, but payload ID is not a secret. |
| OTP/recovery storage | Pending/reset/invitation schema and handlers | SHA-256 hashes in DB; raw values only used for delivery/validation. Six-digit OTP has low entropy if DB hashes are stolen; 32-byte recovery/invitation tokens are high entropy. No raw OTP logging found. |
| Reset/invitation URL | `server.js:120,207`; React token routes | Bearer token in frontend path; normal mechanism with history/log/referrer considerations. Actual third-party leakage is unverified. |
| Public tournament content | Detail/asset serializers | Public event metadata and attachment names/content. Creator's private user row/hash not exposed. Event descriptions can contain whatever the Organizer publishes; no draft/private state exists. |
| Aadhaar/bank/payment data | `TournamentRegistration`, lines 69–74 | Fields are local and passive. No storage/transmission implementation; no existing server-side Aadhaar disclosure demonstrated. Do not use public asset routes for future private documents. |
| Vite/client environment | Only `import.meta.env.VITE_API_URL` used | API origin is intentionally public. No source reference that exposes DB/JWT/SMTP secret keys to the client was found. Actual hosted environment values were not read. |
| Existing generated frontend files | Limited marker scan of HTML/CSS/JS | No known backend fallback credential, backend secret-key names or private-key marker found. Existing build age and arbitrary-secret absence cannot be certified by marker scans. |

Tracked filename scan matched no `.env`, PEM/private-key/container-secret/credential files. `.env.example` files contain configuration keys/templates; only key names were read for this assessment. `.gitignore` excludes environment/certificate/key patterns. Ignore rules do not remove already committed historical secrets; no historical clean-bill-of-health is asserted.

Recommended corrections: eliminate/rotate known defaults as applicable; structured allowlisted logging with body/token/credential redaction; restricted log access/retention; strict reset-page referrer/cache policy; deliberate JWT storage/session strategy. Do not log actual credential input to reproduce the logging finding.

## 8. Predictable Identifier Assessment

| Identifier/proof | Generation/exposure | Security assessment |
| --- | --- | --- |
| User ID | BIGINT auto-increment; own profile/JWT subject | Predictable, but not sufficient to authenticate. Protected queries use verified JWT identity. No confirmed IDOR. |
| Tournament/asset ID | Auto-increment; public list/detail/URLs | Public enumeration is consistent with public discovery. Randomizing all IDs would not provide required authorization for future private resources. |
| Pending/reset/invitation DB row ID | Auto-increment; internal operations | Raw row ID is not accepted as account-verification/reset/invitation proof. |
| Registration ID | No schema/API | Not implemented; no predictable registration credential to assess. |
| OTP | `crypto.randomInt(100000,1000000)` → six digits | Cryptographic randomness but only 900,000 values; relies on expiry/attempt limits and abuse controls. No sequential/time-derived OTP observed. |
| Password reset / Admin invitation | `crypto.randomBytes(32).toString('hex')` | 256-bit random secret; SHA-256 lookup; format check passed in isolation, entropy conclusion comes from crypto API. Not a database-ID credential. |
| Session JWT | HMAC-signed user/timing claims | Readable/repeatable payload properties do not permit forging a signature. Random jti is not required for basic signature security, but a revocation/session design is missing. |

**No insecure use of a sequential DB ID as a reset/OTP/session secret was found.** Recommend opaque public identifiers only where they reduce disclosure or improve product boundaries; enforce ownership regardless. Missing rate limits, not the existence of numeric public IDs, are the immediate abuse-control issue.

## 9. API Security

### Complete route security inventory

All endpoints are in `backend/src/server.js`; the 15-route inventory was checked against source.

| Method / route | Security checks | Main risks / limits |
| --- | --- | --- |
| GET `/api/health` (64) | Public; DB-ready middleware | Not independent liveness; no private DB results returned. |
| POST `/api/auth/register` (66) | Name/email/password/role validation; unique-email lookup; hash + pending record | GG-01 external seed risk is separate; GG-03 throttling/cooldown reset; GG-09 inputs; GG-10 enumeration. |
| POST `/api/auth/verify-email` (90) | Stored hash/expiry/attempt check; promotion transaction | No atomic attempt claim/read lock; OTP/type/clock edge cases not runtime-tested. |
| POST `/api/auth/resend-verification` (102) | Pending lookup; one-minute resend cooldown | Distinguishable replies; register bypasses cooldown; delivery ambiguity. |
| POST `/api/auth/login` (110) | bcrypt compare; same failure text; signed JWT | No request throttle, no verification-state gate; timing discrepancy potential. |
| POST `/api/auth/forgot-password` (117) | Generic normal response; random hashed expiring token | No rate limit; response timing/SMTP failures may differ; delivery unverified. |
| POST `/api/auth/reset-password` (124) | Password policy; valid unused unexpired token | GG-05 race/partial writes; GG-04 no session invalidation. |
| POST `/api/auth/change-password` (131) | `auth`, old password, self ID | GG-04 no session invalidation; GG-08 password truncation. |
| GET `/api/user/profile` (137) | `auth`, own DB row, projection | No current object-ID selector; no confirmed IDOR. |
| GET `/api/tournaments` (149) | Public; allowlisted status | No pagination/request quotas; metadata intentionally public. |
| GET `/api/tournaments/:id` (157) | Public; parameterized ID; 404 | No numeric ID schema; no private data policy to bypass. |
| GET `/api/tournament-assets/:id` (164) | Public; parameterized ID; MIME + nosniff | Public BLOB resource load; not private-document storage. |
| POST `/api/tournaments` (170) | `auth` + exact Organizer role; validation; transaction | No non-Organizer bypass found; global parser still runs before guard; no quotas/full file safety checks. |
| POST `/api/admin/invite` (203) | `auth` + exact Admin; target existence; random token | Nullable target verification unchecked; email abuse limited to existing Admin but no quota; non-atomic steps. |
| POST `/api/admin/accept-invite` (210) | `auth`, valid token, matching email | GG-05 non-atomic consumption; single role replaced. |

GET is used for reads and POST for state changes; no mutating GET route was found. There is no player-entry endpoint, tournament update/delete endpoint, or generic account update endpoint. Unimplemented operations are not credited as secure implementations.

The 5 MB global JSON limit and file limits exist; **request size limits are not missing**. They do not bound request rate, total stored tournaments, public response sizes or compressed-body parser defects. JSON parsing occurs before auth, so an authenticated-only route does not protect its parser from anonymous malformed requests.

CORS restricts browser-readable responses to a configured origin; it is not an authentication mechanism and does not block direct API clients. No wildcard origin is hardcoded. No cookie-based ambient authentication is used, so conventional cross-site form CSRF cannot normally attach the localStorage bearer token; lack of a CSRF token is not reported as a confirmed bypass. Same-origin XSS would still be powerful.

No generic redirect/remote-fetch endpoint, user-controlled filesystem path, or raw message transport option was found. Uploaded filenames are stored metadata, not local paths. API/body-parser/Nodemailer dependencies still require the advisory review below.

## 10. Database Security

### Controls and constraints

- `mysql2/promise` placeholders bind application values. Status/sort SQL uses constant branches; migration table names are a fixed list; database identifier is stripped to a constrained character set (`server.js:240`). No confirmed SQL injection was found.
- Schema unique email/token hashes, role enums, PK/FK relationships and cascades provide integrity controls (`schema.sql`). Role/owner fields are chosen explicitly by backend code. Tournament creator is `req.user.id`, not a caller parameter.
- Optional TLS uses CA plus `rejectUnauthorized:true` (`server.js:227–234`); `loadDatabaseCa` normalizes environment certificate text or reads a local CA. Certificates themselves are not passwords; no private key was found in the tracked inventory.
- `DB_SSL` must explicitly equal `true` to enable driver TLS. Aiven hostname enforcement, provider requirements, configured TLS and network restrictions were not verified. Plaintext live DB traffic is **not** confirmed; secure connectivity is conditional.

### Least privilege and state consistency

**GG-14:** app initialization can create the database, execute schema DDL, alter role enums, rewrite account roles/verification and delete pending signup for the fixed Organizer (`server.js:218–265`). Setting `DB_CREATE_DATABASE=false` disables database creation only, not all DDL/seed writes. Runtime and migrations are not separated. Actual DB grants are unknown, but automatic migration paths require broad permissions when used. Prefer separate versioned deployment migrations and least-privilege runtime DML access.

Transactions exist for (a) verified user insert + pending delete, and (b) tournament + attachments; rollback/release logic is present. This is positive evidence, not proof that all multi-step operations are atomic. Reset/password token use and invitation create/accept use separate queries. OTP is read outside its promotion transaction. SELECT-then-INSERT Organizer seeding and startup enum upgrades can race across instances; no migration lock/version ledger is present.

**GG-17 conditional:** OTP timestamps combine JS `Date` serialization, MySQL `NOW()`, date strings and local `new Date(...)` parsing without an explicit pool/session timezone. SQL/app timezone mismatches could weaken or shorten lifetime checks. Tournament timestamps are more explicit (manually stored UTC and compared with `UTC_TIMESTAMP`). No clock failure was reproduced; test token expiry with controlled app/DB zones in staging.

No DB grant/encryption-at-rest/backup/log/audit/retention setting was accessed. Expired pending/reset/invitation rows have no application cleanup job. No encrypted Aadhaar/payment table exists because operational tournament entry storage is absent.

## 11. OTP and Email Security

`sendMail` is generic SMTP, not a verified Brevo-specific integration. `EMAIL_HOST/PORT/SECURE/USER/PASSWORD/FROM` are server keys; no client exposure was found. SMTP credentials were not read or printed.

| Control | Current implementation | Gap / verification limit |
| --- | --- | --- |
| Randomness | Node cryptographic randomInt for OTP | Secure API, small OTP space; no random/timestamp-based fallback. |
| Storage | SHA-256 code hash; password already bcrypt-hashed while pending | No raw OTP DB field; six-digit hashes can be exhaustively searched after DB compromise. Never treat OTP hash as strong at-rest secrecy by itself. |
| Validity | 15 minutes; verification rejects expired pending record | GG-17 timezone configuration unverified. |
| Attempts | Reject after five recorded failures | Non-atomic read/increment permits concurrency overshoot; rejected attempts still increment unsigned tinyint indefinitely, risking overflow errors. No load/concurrency attack executed. |
| Resend | One-minute cooldown on resend; fresh code replaces previous and resets attempts | Full signup upsert bypasses that cooldown and resets state, although it also changes the OTP. No global email/rate limits. GG-03. |
| Successful use | User inserted and pending row deleted in a transaction | Code is unavailable after successful delete; concurrent pre-read behavior lacks row locking. No proof of arbitrary account activation. |
| Activation | Ordinary signup inserts users only after correct OTP | Provisioned fixed Organizer is deliberately verified without email; other unverified user rows are not blocked by login/auth. GG-02/GG-13. |
| Email delivery | Nodemailer transport/sendMail with server credentials | Missing config logs recipient/subject and returns success path without sending; thrown mail errors occur after some DB changes. GG-12. |
| Password-reset email | Random hashed token, 30-minute validity, configured frontend origin | No user-supplied redirect host in backend mail link; external configuration and transport unknown. |
| Enumeration | Login generic text; forgot normal response generic | Signup says duplicate email; resend distinguishes pending status; timing/SMTP failure differences untested. GG-10. |

SMTP `secure:false` on a STARTTLS-capable submission port does **not** by itself mean passwords are sent plaintext: Nodemailer can upgrade automatically. However, `requireTLS` is not set, so mandatory encryption against downgrade/plaintext fallback is not explicit in source. Actual provider negotiation requires a separate authorized check. Do not disable certificate validation to make mail work.

Nodemailer advisory paths differ: recipient parsing receives input derived from public signup, but SQL email-column constraints and exact parser grammar affect exploitability. Other advisories require caller-controlled `raw`, OAuth2, jsonTransport, transport name, structured recipient arrays, List headers, or DKIM configuration that these routes do not expose. Do not label every library advisory as an available remote SSRF/SMTP injection in this app.

## 12. Frontend Security

- JWT is attached in an Authorization header by `services/api.js:6`; raw token is not in public page URLs. `AuthProvider` restores identity through the protected profile API. Browser changes to context/localStorage role data cannot bypass backend DB role checks.
- JWT localStorage is an intentional design choice with script-access risk (GG-11). There is no refresh/session revocation mechanism, and restore treats every API failure as invalidation, including outages. Deleting localStorage on logout does not revoke copied tokens.
- React renders strings as text; no unsafe HTML sink was found. Existing markup/accessibility defects such as nested branding links are not automatically XSS. CSP/security headers are not configured in application/Vercel source; hosting headers could differ.
- **GG-06, verified in isolation:** `Login` (`App.jsx:19`) permits a `redirect` starting with `/` unless it starts `//`. A slash-plus-backslash authority-like path passes this test. With the installed router's actual `resolveTo`/browser history implementation and a mock that models same-origin `pushState` rejection, the fallback reached `location.assign` for an external origin. No browser was navigated. Preconditions: user opens attacker-influenced login URL and successfully logs in; impact is external redirect/phishing, **not automatic JWT disclosure**. Use a strict internal-route allowlist or canonicalize/validate against the application's origin, rejecting backslashes/control characters, and update routing dependencies. This aligns with the [React Router backslash-navigation advisory](https://github.com/advisories/GHSA-wrjc-x8rr-h8h6).
- Reset/invitation paths contain bearer proof. Auth pages import external fonts; absent explicit referrer policy is a review item, not proof those fonts receive full token paths. Check actual headers/browser behavior and redact access logs.
- Vite's `VITE_*` variables are public build inputs. Current code reads only API base URL. Avoid adding server secrets under that prefix. A misconfigured API origin can send credentials/bearer tokens to the configured destination; actual build configuration must be trusted and verified.
- Player registration is client-only/passive. Neither its required fields nor date/role conditions enforce a nonexistent submission API. Future APIs must independently check identity, role, eligibility, past/deadline state, duplicates and private-document authorization.

## 13. Deployment Security

### Configuration and hosting

`frontend/vercel.json` contains a catch-all SPA rewrite only; no security headers or backend API proxy. Production requires correct HTTPS `VITE_API_URL` and matching `CLIENT_URL`; otherwise the client can fetch HTML/incorrect destinations instead of the API. Backend exports Express and skips `listen` when `VERCEL` is set (`server.js:268–276`). No backend hosted manifest, CI/security workflow, pinned Node engine, or live deployment evidence was found.

Application source does not enforce HTTPS redirects/HSTS/CSP/frame protections/referrer policy. Platform enforcement may exist and remains **UNKNOWN**. Do not assert Vercel serves insecure HTTP based on local development defaults. DB and SMTP TLS are conditional as described above; runtime credential strength/grants and provider networking are unverified. Backend startup automatically mutates schema/accounts and local `listen(port)` does not specify a loopback host; developer network/firewall exposure was not tested.

### Dependency audit method and results

Commands executed from repository root:

```text
npm audit --package-lock-only --ignore-scripts --json
npm audit --prefix frontend --package-lock-only --ignore-scripts --json
npm audit --prefix backend --package-lock-only --ignore-scripts --json
```

Initial sandbox attempts returned npm exit 1 without usable advisory metadata; they were not considered successful clean audits. Repeats with authorized registry network access returned complete metadata/advisories. Each npm process exited **1 because vulnerabilities were reported**; the PowerShell JSON-summary wrapper exited 0. No dependency or lockfile was changed. Audit reports package metadata to npm's advisory service, not application secrets. No `npm audit fix` was run.

| Package / lockfile | Version matched in installed tree | Registry severity | Application relevance and disposition |
| --- | --- | --- | --- |
| `body-parser`, backend | `1.20.8`, via Express `4.22.3` | High | **GG-DEP-01, High.** Compressed-body trailing-byte crash advisory; global `express.json({limit:'5mb'})` retains default inflation before auth. Real deployment exploit not tested. [Official advisory; 1.x fix 1.20.9](https://github.com/advisories/GHSA-27r3-jxmh-p828). |
| `nodemailer`, backend | `6.10.1` | High aggregate | **GG-DEP-02, Medium pending reachability review.** Multiple parser/DoS/address interpretation and option-specific advisories. Recipient parsing is used; many other vulnerable options are not exposed. Registry suggested major upgrade to `10.6.2`; assess all affected ranges and API compatibility rather than blindly upgrading one historical fix. [Representative address-parser DoS advisory](https://github.com/advisories/GHSA-rcmh-qjqh-p98v). |
| `qs`, backend | `6.16.0` | Moderate | **GG-DEP-06, Low contextual.** Reported vulnerable `stringify` comma-array option; app uses query parsing, not this option. No current exploitable stringify path found. Upgrade compatible dependency as maintenance. [Advisory](https://github.com/advisories/GHSA-6pq8-jhm2-2vcw). |
| `react-router` / `react-router-dom`, frontend | Both `6.30.6` | High / Moderate package entries | **GG-DEP-03, Medium contextual**, plus confirmed application redirect GG-06. Four underlying advisories. Declarative browser routing is used, not SSR hydration; trailing-slash route-matching CPU issue is relevant to browser paths. No long-path DoS tested. Registry suggested `react-router-dom 7.18.7` (major). [Route-matching advisory](https://github.com/advisories/GHSA-x8j4-g9rr-8j87). |
| `vite`, frontend development dependency | `6.4.3` | High aggregate | **GG-DEP-04, Low contextual.** Five editor/dev-server advisories. Production static output does not run the Vite development server. Editor command vulnerabilities require the relevant endpoint/editor/developer exposure; one filesystem advisory specifically concerns non-Windows systems. No production RCE inferred. |
| `shell-quote` / `concurrently`, root development dependencies | `1.9.0` / `9.2.4` | Critical / Critical propagated entries | **GG-DEP-05, Low contextual.** One underlying shell-quoting advisory, not two independent critical exploits. Root scripts are fixed commands. Inspected `concurrently/dist/src/command-parser/expand-arguments.js` calls quote on argument strings, not the required comment-token combination. No app-controlled path to the advisory precondition found. [Official advisory; fix 1.11.0](https://github.com/advisories/GHSA-pqg4-j6r4-53mv). |

Advisory counts can change with registry data. Installed/locked version matching was checked, but deployed trees were not. No audit finding for another package is a guarantee that it is vulnerability-free. Recommendations must consider production/dev reachability and compatible patched versions; no upgrade was performed.

### Advisory inventory returned for multi-advisory packages

The following IDs preserve audit traceability without claiming all are exploitable. Links identify the registry disclosures; only the selected primary disclosures above were read in detail.

- **React Router:** [backslash navigation](https://github.com/advisories/GHSA-wrjc-x8rr-h8h6); [SSR error deserialization](https://github.com/advisories/GHSA-337j-9hxr-rhxg); [tab-character redirect normalization](https://github.com/advisories/GHSA-7m2v-44vx-v55w); [route-matching ReDoS](https://github.com/advisories/GHSA-x8j4-g9rr-8j87). SSR-specific handling was not found in this client-only app; the server redirect helper is not used.
- **Vite:** [Windows editor escaping](https://github.com/advisories/GHSA-698v-4r3x-3vcv); [editor CLI flags](https://github.com/advisories/GHSA-r825-w8mm-5pxw); [Windows editor existence check](https://github.com/advisories/GHSA-587h-7wmj-h5pm); [custom middleware script execution](https://github.com/advisories/GHSA-9jrq-w75r-8gcw); [non-Windows filesystem boundary](https://github.com/advisories/GHSA-rq7h-c2jc-7f22).
- **Nodemailer address interpretation/recipient input:** [mm7p-fcc7-pg87](https://github.com/advisories/GHSA-mm7p-fcc7-pg87), [rcmh-qjqh-p98v](https://github.com/advisories/GHSA-rcmh-qjqh-p98v), [wmmp-3585-3rmp](https://github.com/advisories/GHSA-wmmp-3585-3rmp), [2x7j-588g-ccc2](https://github.com/advisories/GHSA-2x7j-588g-ccc2), [cc9r-2j5m-2m83](https://github.com/advisories/GHSA-cc9r-2j5m-2m83), [8vvx-rff5-p5rq](https://github.com/advisories/GHSA-8vvx-rff5-p5rq), [v53p-9fqp-m79j](https://github.com/advisories/GHSA-v53p-9fqp-m79j), [8c8m-p3m8-cjg8](https://github.com/advisories/GHSA-8c8m-p3m8-cjg8), [m943-m63m-w62w](https://github.com/advisories/GHSA-m943-m63m-w62w), [85x2-q946-cp5h](https://github.com/advisories/GHSA-85x2-q946-cp5h), [g73g-hqqh-jr95](https://github.com/advisories/GHSA-g73g-hqqh-jr95). Structured-array inputs are not accepted by `cleanEmail`; string parser syntax is a separate concern. DB/email-validation restrictions also affect reachability.
- **Nodemailer transport/header/content features:** [c7w3-x93f-qmm8](https://github.com/advisories/GHSA-c7w3-x93f-qmm8), [vvjj-xcjg-gr5g](https://github.com/advisories/GHSA-vvjj-xcjg-gr5g), [268h-hp4c-crq3](https://github.com/advisories/GHSA-268h-hp4c-crq3), [wqvq-jvpq-h66f](https://github.com/advisories/GHSA-wqvq-jvpq-h66f), [p6gq-j5cr-w38f](https://github.com/advisories/GHSA-p6gq-j5cr-w38f), [8m3c-c648-2xjj](https://github.com/advisories/GHSA-8m3c-c648-2xjj), [6vj9-mwq6-2f5v](https://github.com/advisories/GHSA-6vj9-mwq6-2f5v), [r7g4-qg5f-qqm2](https://github.com/advisories/GHSA-r7g4-qg5f-qqm2), [39m8-27wv-hr27](https://github.com/advisories/GHSA-39m8-27wv-hr27), [4ffr-jq9g-5ffx](https://github.com/advisories/GHSA-4ffr-jq9g-5ffx), [4g23-2xm8-66gc](https://github.com/advisories/GHSA-4g23-2xm8-66gc). Routes do not pass client-controlled raw/file/URL content, transport identity or List headers; SMTP-server/configuration features require separate analysis, not an automatic SSRF claim.

## 14. OWASP Risk Mapping

Mapping uses the [OWASP Top 10:2021 category names](https://top10.owasp.org/2021/) requested by the brief and [OWASP API Security 2023](https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/). It is a classification aid, **not a compliance certification or a claim that every category has a vulnerability**.

| OWASP category | Relevant evidence | Assessment |
| --- | --- | --- |
| A01 Broken Access Control | GG-02 startup re-grants; IDOR inventory | Provisioning/revocation policy weakness; no confirmed current direct API BOLA. |
| A02 Cryptographic Failures | GG-08 truncation; GG-11 token storage; TLS conditionality | Hashing/signing/random token primitives exist. No broken HS256 or disabled certificate check found. |
| A03 Injection | GG-09 validation; safe SQL bindings; dependency advisories | No confirmed app SQL injection or React HTML injection. Root command-injection advisory has unmet app reachability; not equivalent to server RCE. |
| A04 Insecure Design | GG-03 abuse controls; GG-04 sessions; GG-05 one-use races | Material application lifecycle gaps. |
| A05 Security Misconfiguration | GG-01 default credential; GG-14 startup DDL; GG-15 headers/transport policy | Source configuration gaps confirmed; live hosting/grants unknown. |
| A06 Vulnerable and Outdated Components | GG-DEP-01 through GG-DEP-06 | Affected versions confirmed by lockfiles/advisory queries; contextual exploitability varies. |
| A07 Identification and Authentication Failures | GG-01,03,04,05,08,10,13 | Defaults, rate/session/token/validation/verification-state weaknesses; JWT rejection controls also verified. |
| A08 Software and Data Integrity Failures | Lockfiles present; no CI enforcement found | No confirmed update-signature/deserialization flaw in application code. SSR router advisory path not used here. |
| A09 Security Logging and Monitoring Failures | GG-07 raw body logs; no structured auth/security audit events found | Sensitive log path confirmed in isolation; external monitoring unknown. |
| A10 SSRF | No remote URL-fetch feature or client-controlled Nodemailer raw/URL option found | No confirmed application SSRF; optional dependency advisories alone are insufficient. |
| API1 BOLA / API3 object-property authorization | Self-scoped private reads/writes; explicit property selection | No current confirmed IDOR or mass assignment. Future entry APIs require independent tests. |
| API2 Broken Authentication | GG-01,03,04,05,13 | Applicable lifecycle/provisioning issues. |
| API4 Unrestricted Resource Consumption / API6 Sensitive Business Flows | GG-03, parser advisories, unpaginated reads/email operations | Rate/flow controls missing; byte limits exist. |
| API5 Broken Function Level Authorization | Exact Organizer/Admin guards | No non-Organizer publishing bypass found; startup privilege re-grant is separate. |
| API8 Security Misconfiguration | GG-07,14,15 | Errors, deployment/migration/TLS policies require hardening and live verification. |

## 15. Security Control Status Matrix

“Yes—isolated” confirms only the named local helper/middleware/library behavior. “No” means unexecuted, not a failed test. Live enforcement remains unverified unless explicitly stated.

| Security control | Implemented | Correctly enforced | Verified by tests | Evidence | Remaining risk |
| --- | --- | --- | --- | --- | --- |
| Password hashing | Yes, bcrypt cost 12 | Correct basic hash/compare; incomplete long-input policy | Yes—isolated compare and truncation | register/login/change/reset; GG-08 | Accepted inputs beyond 72 bytes; known seed literal |
| Email OTP verification | Yes | Normal promotion checks exist; concurrency/rate/clock incomplete | No full OTP lifecycle test | `server.js:66–108` | GG-03,09,13,17 |
| JWT authentication | Yes | Invalid signatures rejected; user reloaded | Yes—isolated auth middleware | `auth`, `signUser` | Key strength unknown; verification-state gate absent |
| JWT expiration | Yes, seven days | Library validates exp | Yes—isolated lifetime/expired rejection | `signUser`, `auth` | No early revocation |
| Logout / session revocation | Local logout only | Removal only; copied JWT not invalidated | Source review; no live replay | `AuthProvider.logout`; hash-update handlers | GG-04 |
| Password reset | Yes, random hashed expiring token | Sequential used/expiry guard; atomic use incomplete | Token format only; no DB test | forgot/reset handlers | GG-05/session invalidation |
| Current password for change | Yes | bcrypt check of authenticated user | Bcrypt primitive only; full route not run | `server.js:131–134` | Need isolated route/DB test |
| Role-based authorization | Yes | Exact Organizer/Admin gates; signup allowlist | Yes—isolated all five roles/allowlist | `organizerOnly`, `adminOnly`, `allowedRoles` | GG-01/02 provisioning; extra Admin model |
| Object-level authorization / IDOR prevention | Yes for implemented private self routes | No source bypass found | Isolated identity scoping; not multi-account HTTP | Profile/change/reset/invite inventory | Future resources unimplemented; live accounts untested |
| Server-side input validation | Partial | Selected strings/lengths/roles/upload checks | Yes—isolated accepted overlength gaps | helpers/handlers; section 6 | GG-08/09 |
| SQL injection prevention | Yes, placeholders | No unsafe user SQL interpolation found | No SQL attack/query execution | All SQL handlers | Live DB/grants/modes unknown |
| XSS prevention | React text escaping; no unsafe sink found | Ordinary text rendering; hosting CSP unknown | No browser test | React components; HTML/CSS/config | Untrusted files; GG-15; no confirmed XSS |
| Sensitive data protection | Partial | Public projection good; logger unsafe | Yes—isolated projection and malformed-error retention | `publicUser`, global logger, frontend storage | GG-01/07/11 |
| Unpredictable security tokens | Yes | Crypto APIs used; not sequential IDs | Isolated format, not statistical entropy | `newToken`, randomInt, hashToken | OTP small space requires abuse controls |
| Rate limiting | Resend cooldown only | Incomplete; signup bypasses cooldown | Static confirmation only | register/resend/login/forgot | GG-03; gateway controls unknown |
| Secure DB connectivity | Optional | CA verification when DB_SSL enabled | No live TLS test in this audit | `connectionOptions`, `loadDatabaseCa` | Actual TLS/provider/network unknown |
| Secrets management | Partial | Server env separation; committed default remains | Filename/marker scans only | `.gitignore`; seed source; Vite API key usage | GG-01; history/environment uninspected |
| Secure error handling | Partial | Generic responses; unsafe raw logs/status handling | Yes—isolated body-parser error check | `server.js:216`, auth catch | GG-07/09 |
| CORS configuration | Yes, single configured origin | Correct source pattern; deployed value unknown | No HTTP origin test | `server.js:22` | CORS is not auth; configuration unknown |
| Account enumeration prevention | Partial | Login/forgot text generic; signup/resend expose state | No live timing/request tests | register/resend/login/forgot | GG-10 |
| Request/upload byte limits | Yes | 5 MB JSON; 3 MB files total; type/count limits | Source only; parser synthetic test unrelated to size | tournament POST, express.json | Rate/DoS/deep document safety |
| Security event monitoring | Minimal console logs | No structured/redacted event pipeline found | No operational inspection | global/logger/sendMail/auth code | GG-07/15; external monitoring unknown |

## 16. Vulnerability Findings

### Critical

**No critical application exploit was confirmed.** npm reported a critical shell-quote advisory and propagated critical root-tool entry; GG-DEP-05 records its actual development/precondition context. Do not convert that into an unverified production RCE claim.

### High

| Finding ID | Vulnerability | Severity | Affected component | Evidence | Impact | Recommended fix |
| --- | --- | --- | --- | --- | --- | --- |
| GG-01 | Source-known fallback Organizer credential | High | `initializeDatabase`; auth login | `server.js:261`, test:19; committed source | Privileged compromise if seeded default remains active | Authorized one-time secret-based provisioning; remove default; rotate/revoke affected credential/sessions |
| GG-02 | Startup automatically re-grants privileges/verification | High | Organizer provisioning | `initializeDatabase`, lines 258–265 | Role revocation undone; applicable existing identity promoted | Explicit revocable provisioning; no automatic re-grant |
| GG-03 | Missing abuse controls; resend cooldown bypassed through signup | High | Public auth/email endpoints | register upsert resets state; cooldown only in resend | Password guessing, email/cost/CPU abuse, signup interruption | Per-account/IP/global quotas and cooldown shared by signup/resend; atomic attempts; monitoring |
| GG-04 | Bearer sessions survive logout/password reset/change | High | `signUser`, `auth`, `AuthProvider.logout` | Seven-day JWT; no revocation/version checks | Stolen token remains usable including privileged roles | Define session lifecycle; revoke on recovery/security change; shorter access lifetime plus controlled refresh as appropriate |
| GG-DEP-01 | Vulnerable compressed JSON request parser | High | Global Express parser / backend lock | body-parser `1.20.8`; `server.js:23`; advisory | Potential unauthenticated process availability loss if deployment reaches vulnerable path | Compatible patched parser/Express tree; consider rejecting unnecessary compressed bodies; isolated regression |

### Medium

| Finding ID | Vulnerability | Severity | Affected component | Evidence | Impact | Recommended fix |
| --- | --- | --- | --- | --- | --- | --- |
| GG-05 | Non-atomic one-use recovery/invitation consumption | Medium | reset-password, accept-invite; related OTP promotion | Separate SELECT/update/consume operations, lines 127–128,211–213 | Concurrent reuse or partial security-state change | Transaction plus conditional claim/row lock; idempotent outcomes |
| GG-06 | Login redirect validation permits external navigation | Medium | `Login`, installed router | `App.jsx:19`; isolated mock history check; navigation advisory | Post-login phishing redirect with crafted link | Canonical same-origin/internal-route validation; reject backslash/control cases; upgrade router |
| GG-07 | Malformed request secrets can reach raw server logs | Medium | JSON parser → global error handler | `server.js:23,216`; isolated `error.body`/inspection check | Credential/private request-body disclosure to log readers | Redacted structured error fields; omit request bodies/tokens; restrict logs; preserve correct client status |
| GG-08 | Accepted passwords beyond bcrypt 72-byte boundary | Medium | passwordError/register/reset/change | `server.js:32`; isolated bcrypt comparison | Password suffix ignored, unexpected equivalence | Byte-aware maximum or reviewed long-password hashing migration |
| GG-11 | Script-readable persistent JWT storage | Medium, conditional | `AuthProvider` / API client | `AuthContext.jsx:7–9`, `api.js:3` | Same-origin script/local profile compromise exposes bearer | Reviewed storage/session design; XSS defenses/CSP; limit token lifetime and support revocation |
| GG-12 | Mail workflow can report success without delivery | Medium | `sendMail`, signup/recovery/invite | `server.js:35–42`, success paths | Broken verification/recovery availability and misleading feedback | Validate production mail configuration; delivery/outbox status/retry; honest responses |
| GG-13 | Unverified stored accounts are not rejected at auth | Medium, conditional | login/auth/Admin target checks | No verified predicate; isolated null-verification row accepted | Bypass intended activation invariant for externally introduced rows | Explicit verified-account gate and controlled provisioning exceptions |
| GG-14 | Runtime startup requires/uses migration and privileged writes | Medium, conditional | `initializeDatabase` | lines 218–265; no migration lock | Broad grants, concurrent startup faults, unexpected role/data writes | Versioned deployment migrations; least-privilege runtime; coordinated bootstrap |
| GG-16 | Integration test has no isolated-database fence | Medium, operational | Existing integration test | DB/secret loading and INSERT/DELETE fixture paths | Accidental production mutation during testing | Explicit test-environment guard and isolated credentials/database/SMTP sink |
| GG-DEP-02 | Multiple affected Nodemailer paths/options | Medium contextual; registry High | `sendMail`, backend lock | `6.10.1`, advisory inventory | Parser/availability/address risks; optional-feature exposure varies | Reviewed supported upgrade, strict mailbox validation and size limits, safe option regression tests |
| GG-DEP-03 | Affected React Router release | Medium contextual; registry High/Moderate | Browser routing/frontend lock | `6.30.6`, advisory inventory | Redirect path confirmed separately; route CPU availability risk; SSR path absent | Compatible reviewed patched migration; bounded path tests; redirect regression |

### Low

| Finding ID | Vulnerability | Severity | Affected component | Evidence | Impact | Recommended fix |
| --- | --- | --- | --- | --- | --- | --- |
| GG-09 | Inconsistent request type/length/identifier schemas and errors | Low; higher specific consequences separately listed | Auth handlers, ID reads, error handler | Coercion, missing upper bounds/format checks; parser 400 becomes 500 | Bad data, oversized work, misleading failures; not demonstrated SQL injection | Explicit request schemas, canonical IDs, reasonable byte bounds, expected 4xx responses |
| GG-10 | Account/pending-registration enumeration | Low | register/resend; timing possibilities in login/forgot | Duplicate 409; distinguishable resend responses | Reveals membership/pending state; helps targeted abuse | Consistent responses where appropriate; throttle; dummy comparison/timing review |
| GG-15 | Security headers/mandatory transport and monitoring policy absent from source | Low, deployment-dependent | Express/Vercel/DB/SMTP configuration | No header policy; TLS optional; raw/minimal events | Reduced defense in depth; actual hosted protections unknown | Verify/enforce HTTPS/HSTS/CSP/referrer/frame policy, DB TLS/SMTP encryption; redacted security monitoring |
| GG-17 | Token timestamp timezone policy not explicit | Low, conditional | OTP expiry helpers/MySQL date handling | Date serialization/string parsing/NOW without explicit zone | Incorrect token lifetime if app/DB zones differ | Explicit consistent UTC policy; controlled clock/zone expiry tests |
| GG-DEP-04 | Vite development/editor advisories | Low contextual; registry High | Dev dependency `6.4.3` | Five audit advisories; dev-server setup | Developer-machine risk if vulnerable feature exposed | Update dev tooling, keep dev server private, validate editor integration |
| GG-DEP-05 | Shell-quoting advisory in root dev tooling | Low contextual; registry Critical | shell-quote/concurrently | Locked versions; fixed root commands; required comment-token path not found | Potential shell injection only with advisory-specific untrusted call inputs | Patch compatible dependency tree; avoid untrusted command composition |
| GG-DEP-06 | Affected qs stringify option in dependency | Low contextual; registry Moderate | qs `6.16.0` | Advisory; no current `stringify` comma-array call found | Maintenance risk; app exploit not established | Compatible upgrade; avoid unsafe option/input combinations |

### Informational

| Finding ID | Observation | Severity | Component/evidence | Disposition |
| --- | --- | --- | --- | --- |
| GG-INFO-01 | Public sequential IDs are not confirmed IDOR | Informational | schema keys; self/public route inventory | Preserve authorization design; do not replace every PK without reason. |
| GG-INFO-02 | Extra Admin and Chief Arbiter spelling mismatch | Informational | schema enum; `App.roles`; admin handlers | Reconcile intended role model; document that Admin and Organizer are not interchangeable. |
| GG-INFO-03 | Invitation lifetime is 72 minutes, not 72 hours | Informational | `expiry(minutes)` and `expiry(72)`, lines 30/206 | Confirm intended lifetime; no unsupported 72-hour claim. |
| GG-INFO-04 | Player registration/private document backend absent | Informational | passive form and no entry schema/routes | No current entry IDOR tested; implement private storage/eligibility controls before enabling submissions. |

### Preconditions and verification ledger

This ledger applies to the findings above; it distinguishes source-confirmed issues from runtime-dependent consequences and supplies a safe verification method for each.

| IDs | Preconditions | Evidence/verification now | Later authorized verification |
| --- | --- | --- | --- |
| GG-01 | Fresh seed without override, or unchanged default credential | Literal present in tracked source; no live login attempted | Disposable DB, explicit seed overrides, no default login after bootstrap/rotation |
| GG-02 | Fixed identity already exists/demoted or verification cleared; restart | Unconditional existing-account UPDATE in initialization | Disposable fixture; verify demotion persists after normal restarts |
| GG-03 | Endpoint reachable; absent equivalent external limits | Source middleware/handler review; register resets attempts/send time | Small controlled staging requests with sink email; verify shared quotas/lockout atomically, never brute-force production |
| GG-04 | Attacker possesses existing JWT; user/role still present | No revocation check; isolated signature/expiry behavior | Two synthetic sessions; logout/password reset/change revokes as specified |
| GG-05 | Concurrent valid-token requests or failure between writes | Non-atomic source sequence; race unexecuted | Coordinated low-volume staging race/failure injection; one success only |
| GG-06 | Crafted login redirect link plus successful victim login | Verified external assign attempt with installed router and synthetic mock window | Browser test with reserved test domains; ordinary internal destinations preserved |
| GG-07 | Malformed credential-bearing JSON; application log retained/readable | Verified error contains synthetic password and standard inspection includes it; logger logs entire error | In-memory redaction regression; restricted staging log inspection with synthetic values only |
| GG-08 | Two accepted passwords share first 72 bytes | Verified bcrypt equivalence and missing validator upper bound | Byte-boundary/Unicode tests through isolated create/reset/change/login APIs |
| GG-09 | Invalid/coerced/oversized values submitted | Static field review; isolated accepted overlength examples | Schema fuzz/boundary tests against isolated app, not destructive loads |
| GG-10 | Unauthenticated requests and response observation | Distinct response branches; timing untested | Synthetic existing/nonexistent accounts, controlled comparison without user enumeration |
| GG-11 | Same-origin script or local browser-profile access | localStorage use confirmed; no XSS exploit found | Review CSP/storage architecture and synthetic script/session recovery tests |
| GG-12 | Missing/failing SMTP setup | Silent-return and post-write mail call code | SMTP sink/unavailable transport simulation; correct delivery state/feedback |
| GG-13 | A user row has no verified timestamp | Isolated mock row passes auth; ordinary signup still verifies | Isolated unverified/migrated/provisioned account cases; explicit authorized exceptions |
| GG-14 | Runtime grants/migrations applicable; overlapping cold starts | Startup DDL and SELECT/INSERT seed confirmed | Read grants with authorization; disposable concurrent startup tests |
| GG-15 | Hosting does not add missing defenses or TLS config is unsafe | No application policies found; actual headers/encryption unknown | Authorized HTTPS/header, DB TLS and SMTP negotiation review; log/event review |
| GG-16 | Test run points to production configuration | Test source opens configured DB and writes/deletes | Verify harness refuses non-test database/environment before any connection/writes |
| GG-17 | Application and DB serialize/parse dates in mismatched zones | Source risk only; no clock mismatch reproduced | Controlled clock/session timezone tests at expiry boundaries |
| GG-DEP-01 | Vulnerable parser receives matching encoded request; gateway may affect reachability | Version/advisory and default inflation path confirmed; crash test not run | Patched isolated parser regression in expendable process; no production payload |
| GG-DEP-02 | Vulnerable recipient syntax/options reachable | Version confirmed; optional inputs largely not exposed; DB length/schema can constrain recipients | Sink transport, bounded parser tests and API-specific reachability analysis; no real mail/DoS |
| GG-DEP-03 | Attacker-influenced navigation/path; SSR only for SSR issue | Versions and redirect mock check; no large-path stress | Browser path limits/regression; SSR tests only if SSR is later introduced |
| GG-DEP-04 | Vulnerable dev/editor feature exposed/invoked | Versions/advisories; exploitation untested | Local disposable development setup with reviewed safe regressions |
| GG-DEP-05 | Required comment token plus attacker-controlled line terminator passed to quote then a shell | Package match; no equivalent application/dev command composition found | Patch and unit-test string quoting without executing generated untrusted shell commands |
| GG-DEP-06 | Specific stringify option/input shape used | Package match; relevant call absent from app | Dependency regression/unit tests; do not treat unrelated query parsing as proof |

## 17. Recommended Remediation Plan

Recommendations only; no fix was applied.

1. **Contain the highest-impact paths.** Inventory actual Organizer provisioning/default-credential use without exposing values; rotate/revoke as applicable; eliminate implicit re-grants. Patch the backend request-parser dependency through a reviewed compatible update, then review remaining backend/runtime advisories. Re-run audits without applying blind forced upgrades.
2. **Make authentication abuse-resistant.** Shared per-account/IP/global rate policies for signup/resend/verification/login/recovery; atomic attempt handling and one-use token claim; deliberate JWT invalidation/rotation after recovery/security changes; enforce verification invariants for provisioned as well as normal users.
3. **Correct confirmed local findings.** Redacted structured logger and correct 4xx errors; robust internal redirect policy and router update; byte-aware/password-hashing policy; strict request schemas. Add synthetic regression tests for the exact accepted/invalid cases rather than production attacks.
4. **Separate operations from runtime.** Versioned migrations and one-time provisioning under deployment credentials; least-privilege API DB account; explicit TLS and timestamp policies; private dev servers; CI dependency/security checks and supported Node/package lifecycle.
5. **Create a safe test environment before expanding tests.** Isolated DB and SMTP sink; hard guard against production configuration; two-user/two-organizer authorization fixtures; deterministic token clocks; browser redirect/role tests. Existing integration fixtures are not safe merely because they delete themselves afterward.
6. **Review hosted defenses with explicit authorization.** HTTPS/HSTS/CSP/frame/referrer/cache headers; actual CORS/API origins; log redaction/access/retention; Aiven TLS/grants/networking and SMTP encryption/provider state. These remain unknown after this repository-only assessment.
7. **Design registration security before activation.** Authenticated Player-only POST, object-level entry ownership, eligibility/deadline/duplicate rules, private identity-document storage and retention, authorization on downloads, and payment review/audit semantics. Keep public brochures separate from private player documents.

Acceptance criteria should name what each future test proves. A build, an unexecuted test file, or an npm audit clean result alone must not be treated as an end-to-end security pass.

## 18. Security Readiness Conclusion

| Required question | Evidence-based answer |
| --- | --- |
| 1. Which security features are implemented? | bcrypt hashing/comparison; signed/expiring JWTs; signed-subject identity lookup; exact role guards and signup allowlist; random/hash/expiry token mechanisms; SQL parameterization; selected transactions; public-user projection; request/file byte bounds; conditional CA-verified DB TLS. |
| 2. Which are incomplete? | OTP abuse/concurrency/clock policy; session lifecycle; one-use reset/invitation semantics; verification-state enforcement; validation/error redaction; email delivery handling; provisioning and least privilege; dependency/security-header operational maintenance. |
| 3. Which are missing? | Application request rate limiting beyond resend cooldown, server session revocation, robust redacted security-event pipeline, isolated-test fence, general revocable Organizer provisioning, explicit hosted header/TLS verification, and private operational registration APIs/controls. |
| 4. Any confirmed IDOR? | **No confirmed current IDOR/BOLA found.** Private implemented queries are self/capability scoped; public IDs identify public content; entry/child/assignment APIs are absent. No live account access was attempted. |
| 5. Missing server input validation? | **Yes.** Type/length/byte/format/identifier/claim-shape checks are inconsistent; password truncation and accepted upper-bound gaps were confirmed locally. SQL injection was not demonstrated. |
| 6. Is sensitive data exposed? | **Yes in source/conditional logs:** fallback seed credential is committed; parser exceptions can log submitted secrets. JWT is intentionally delivered/stored client-side with conditional script exposure. Actual DB/SMTP/JWT secret values or live leakage were not inspected/disclosed. |
| 7. Predictable identifiers used insecurely? | No sequential database ID was found serving as an authentication/reset/OTP proof. Public numeric IDs are not vulnerabilities on their own. Small OTP space plus weak abuse controls remains important. |
| 8. Can Player/Parent/Chief Arbiter use Organizer APIs? | Valid requests in those stored roles fail `organizerOnly`, verified in isolation. Editing frontend state does not change DB role. Seed/default/re-grant weaknesses are separate routes to privileged identity risk, not a direct role-guard bypass. |
| 9. Are auth and reset secure? | Good primitives and rejection checks exist, but **not sufficiently complete** for a production-security claim: defaults/throttling/revocation/races/validation/logging remain. No real-world account takeover was attempted or asserted. |
| 10. Ready for production from security perspective? | **Not ready to certify.** Address confirmed high-priority issues, patch affected dependencies, complete isolated route/DB/browser regressions, and verify actual hosting/provider defenses. No invented security-completion percentage is provided. |

**Final summary:** foundational controls are present and several helper/middleware rejection behaviors were verified safely. The highest-priority confirmed weaknesses concern privileged defaults/re-grants, abuse controls, revocation, logging and redirect/password-boundary validation; reset/invitation concurrency and deployment protections remain unresolved. Published dependency advisories require contextual remediation, especially the request parser. No application/database/deployment fixes were made, no production data was accessed, and no commit or push was performed.
