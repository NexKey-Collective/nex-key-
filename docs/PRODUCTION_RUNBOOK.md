# Production release and operations

## Verified release baseline

[PR #3](https://github.com/NexKey-Collective/nex-key-/pull/3) merged the buyer-journey and production-readiness changes into `main` on November 10, 2026. The application merge commit is `de2a88aa09ea33be247b9ef2307cd0cca493a610`; its tested source head is `858c4fd7bd60f341578ad16c3ca14e245291acf7`.

The [pull-request Production checks run](https://github.com/NexKey-Collective/nex-key-/actions/runs/42884885796) passed dependency installation, both dependency audits, backend/frontend tests, the frontend build, and desktop/mobile browser journeys. Local verification also passed the backend Docker build. The verified test suite contained 26 unit/integration tests and 12 browser journeys; browser journeys mock external services.

Use this commit and CI run as a code-verification reference when preparing deployment. Before release, record the actual Railway deployment ID and frontend artifact alongside the commit, then complete the staging checks below. A merged commit and passing CI do not establish that the production environment has been configured or deployed successfully.

## Local setup

Use Node 22.12 or newer within the Node 22 line (`nvm use`). Run `npm ci --prefix Backend` and `npm ci --prefix Frontend`.
Copy each `.env.example` to `.env` (backend) / `.env.local` (frontend); fill values from the intended environment. Never commit credentials. Backend requires the Airtable token/base and Firebase service account. The frontend Firebase defaults remain the current project; use all `VITE_FIREBASE_*` overrides for a separate staging project. Enable Email/Password and Google providers and authorize each frontend hostname in Firebase Authentication.

Run `npm run dev --prefix Backend` and `npm run dev --prefix Frontend` in separate terminals. Test with `npm test --prefix Backend`, `npm test --prefix Frontend`, `npm run build --prefix Frontend`, and `npm run test:e2e --prefix Frontend` (first install browsers: `cd Frontend && npx playwright install chromium`). Browser tests intercept external services and never send customer email or write production data.

## Railway backend

The checked-in Dockerfile uses a repository-root build context and Node 22. In Railway service settings, set **Root Directory `/`**, **Config File `/railway.toml`**, and remove conflicting custom build/start commands. Docker copies only the backend and installs its locked production dependencies. This repository cannot prove the current dashboard setting: verify it before releasing. Do not set Root Directory to `/Backend` with this Dockerfile.

Set `NODE_ENV=production`, `AIRTABLE_TOKEN`, `BASE_ID`, `FIREBASE_SERVICE_ACCOUNT`, `ALLOWED_ORIGINS` (comma-separated exact frontend origins, no paths/trailing slash), and `GHL_WEBHOOK_SECRET`. Configure GHL's `x-webhook-secret` header to match before deploying: missing secret deliberately disables webhook access. Set `TRUST_PROXY_HOPS` only after checking the ingress topology; for one trusted proxy use `1`. Never use an unrestricted trust proxy setting. Keep one replica until a shared gateway rate limiter and transactional identity store are configured; the current limiter is per process.

Railway uses `/ready` to gate a new deployment. It checks Airtable and Firestore and caches success for 30 seconds; `/health` reports process liveness. Service account must access `buyerMatchSettings`, `matchRecords`, `userMatchState`, and `buyerFavorites` collections. Firebase Admin bypasses Firestore client rules: keep direct client access denied and grant only required service-account permissions.

The Docker image provides `/app/.cache` writable by its non-root user. If Census geocoding is enabled, mount a persistent Railway volume there and verify its ownership for UID 1000; otherwise cache is lost on deployment.

## Frontend hosting

Set `VITE_API_URL` to the deployed backend `/api` URL before building. Run `npm ci` and `npm run build` from `Frontend`; publish `Frontend/dist`. Keep SPA fallback enabled (`wrangler.toml` / `Frontend/vercel.json`). Add the actual frontend origin to backend `ALLOWED_ORIGINS` and Firebase authorized domains. Firebase-hosted email action handlers complete verification/reset; customize their email templates and authorized domains in the Firebase console. Test email delivery with a staging mailbox.

## Release verification

1. Pass CI and inspect the browser test report. CI uses mocked external services; it does not certify cloud configuration.
2. In staging, create an email/password user, receive verification email, follow its link, and select **I've verified my email**. Confirm successful account sync. Verify Google login too.
3. Seed a GHL Buy Box for a staging email. Confirm a verified account sees it, including a legacy Airtable user-ID link. Ensure another account cannot read/edit it. Unverified accounts cannot claim submissions.
4. Create/edit criteria and ZIP/radius/weights, then open deals. Check scores, explanations, best-match sort, and matches filter; verify changed settings affect results. Test no Buy Box and zero matches.
5. Save/unsave deals, reload and sign in on another device; verify isolation between users. Legacy browser favorites import once after successful upload.
6. Open a property and verify inquiry email includes its address/link (do not send to the business inbox during automated checks). Verify sold listing and upstream outage messages, and unknown-route recovery.
7. Request password reset with a staging mailbox; complete the reset and log in with the new password. Verify sync failure/retry and a backend outage.
8. Send a GHL staging event with missing/wrong/correct secret; check rejected/rejected/success. Confirm no customer payload appears in logs.

## Monitoring

The API writes JSON request logs containing request ID, method, path, status and duration; no authorization headers, request bodies, or query strings. Use Railway logs to inspect error rates and latency and correlate `X-Request-ID`. Configure an external uptime monitor for `/health` and `/ready` every minute, alert on repeated failures (e.g. 3 consecutive), and configure Railway restart/deployment-failure alerts. Monitor HTTP 429/5xx and Airtable quota usage. Provider dashboards/alert destinations must be connected by an operator; no external monitor has been provisioned by this change.

Airtable transport times out at 10s; read operations have a deadline and one bounded retry on transient 5xx. Writes are not retried automatically because uncertain writes can duplicate records. 429 returns promptly; cache refresh backs off 30s. Firestore RPC retry budget is 15s. Map geocoding remains optional background work. API client reads retry once; account/favorites writes require an explicit retry.

## Rollback and data

Before release record the last successful Railway deployment and frontend artifact/commit. If readiness fails, Railway should retain the previous healthy deployment; confirm behavior in the service. For regressions redeploy the previous successful Railway image and matching frontend artifact. Restore environment values separately if changed. Do not reset user data as part of code rollback.

This release stores favorites in Firestore under `buyerFavorites/{uid}/deals/{dealId}`. Older frontends cannot show cloud favorites. Verified account sync upgrades a matching legacy Buy Box `userId` from Airtable ID to Firebase UID; record affected staging/production records before rollout and preserve their original values in your normal backup. Schedule Airtable exports and Firestore backups and verify a restore in staging. Existing duplicate Buy Boxes and conflicting identity links require operator review; they are not bulk-rewritten automatically.

## Product scope

Daily personalized notifications are not implemented by this application. Copy now promises personalized scores while browsing. Enable alert promises only after an independently verified GHL notification workflow, user consent/unsubscribe handling, and delivery monitoring exist. Property inquiries open the user's email application; automated CRM inquiry capture is not implemented.

## Implementation references

- [Firebase user recovery and verification](https://firebase.google.com/docs/auth/web/manage-users)
- [Firebase authentication dependency setup](https://firebase.google.com/docs/auth/web/custom-dependencies)
- [Railway monorepo root/config settings](https://docs.railway.com/deployments/monorepo)
- [Vite 7 Node requirements](https://v7.vite.dev/guide/migration.html)

## Outbound GHL contact sync

Set backend secrets `GHL_PRIVATE_INTEGRATION_TOKEN` (sub-account Private Integration with `contacts.write`) and `GHL_LOCATION_ID`. Keep the token in backend environment settings. The inbound `GHL_WEBHOOK_SECRET` serves a separate purpose.

Set `GHL_CUSTOM_FIELD_IDS` to the JSON mapping in `Backend/.env.example`, replacing every empty value with the corresponding GHL contact custom field ID. Use text fields for the mapped preferences and a multi-line text field for `weights`, which contains JSON. `zipCodes` contains the signup ZIP codes of interest. `zipCode` and `radiusMiles` contain the Buy Box matching location. Name, email, and phone use standard GHL contact fields. Use the existing preferred-state/city/strategy fields when compatible with text values. The service sends comma-separated lists and preserves leading zeros in ZIP codes.

After account email verification, profile saves, Buy Box creates/updates/deletes, matching-setting saves, and account sync enqueue delivery in Firestore `ghlContactSync`, keyed by Firebase UID. The backend worker checks every ten seconds and retries failed delivery with backoff up to one hour. It stores the GHL contact ID and uses it for future updates. Existing linked Buy Boxes supply their GHL contact ID. Initial contact upserts follow the location's duplicate-contact matching settings. Review those settings so email and phone match the intended existing contact.

Without outbound credentials, changes remain queued. With credentials supplied, all field mappings must be configured before startup. Inspect each queue document's `status`, `lastError`, `contactId`, and `syncedAt` to verify delivery. A failed delivery retains its pending data across restarts. Account sync reconciles saved preferences again after an interrupted save. Existing users enter the queue when they next sign in or save preferences.

After deployment, create a staging signup, confirm its standard contact details and ZIP fields in GHL, then save and edit its Buy Box and match settings. Confirm the same GHL contact changes and the Firestore job reaches `synced`. Test retry with a temporary invalid token, restore it, and confirm delivery resumes. Test edits while a delivery is running and verify the latest values arrive. Buy Box deletion clears the mapped Buy Box criteria while preserving signup ZIP codes and matching settings.

API reference: https://marketplace.gohighlevel.com/docs/ghl/contacts/upsert-contact/index.html

### NexKey Website Signups list

Create a new contact Smart List named **NexKey Website Signups**, filtered to contacts whose tags include `nexkey-website-signup`. Every outbound website sync adds that tag through GHL's Add Tags endpoint. GHL creates the tag on first use. Save the filtered view as a new Smart List to make it available as a dedicated list tab. Include name, email, phone, and the mapped preference fields as columns as needed. The worker considers delivery complete after the contact update and list tag both succeed. A failed tag request retries using the saved contact ID.

## Password recovery codes

The forgot-password form offers email or SMS, followed by code entry and a new password. Set backend secrets `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_VERIFY_SERVICE_SID`. Configure a Twilio Verify service for SMS and connect a SendGrid email integration with an authenticated sender and verification-code template. Delivery uses Twilio Verify, and the Firebase Admin SDK changes the password after approval and revokes existing refresh tokens. Configure the Verify service code validity to 10 minutes to match the app.

SMS recovery uses the phone number linked to the Firebase Authentication account. The signup phone field in Firestore is unverified and is insufficient for password recovery. Existing users can use email recovery. Verified phone enrollment must be available before offering SMS recovery to users who have only supplied an unverified signup phone. Google-only accounts should continue using Google sign-in.

Configure Firestore TTL on `expiresAt` in `passwordRecoveryChallenges` and `passwordRecoveryLimits` to remove expired recovery metadata. Enforce backend-only access to these collections. The API enforces expiration independently of TTL deletion, permits five checks per challenge, and applies a shared 60-second destination cooldown plus an IP request limit. It returns the same request response for missing and ineligible accounts. Codes and passwords are never stored or logged by the app.

Deploy and test email and SMS recovery on staging password accounts with verified recovery details. Confirm invalid and expired codes fail, resent codes respect cooldown, successful codes cannot be reused, a new password signs in, and old sessions are rejected. Verify an unverified signup phone cannot reset an account. Test provider outages and missing credentials. Without Twilio configuration the API returns a delivery-unavailable error.

References: https://www.twilio.com/docs/verify/email and https://www.twilio.com/docs/verify/api/verification-check
