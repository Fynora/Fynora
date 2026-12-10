# Vendor and transfer register

Privacy workstream 9. One row per outside service that receives personal data.

- The list matches the Privacy Policy's "Infrastructure & Service Providers" section; adding or removing a service changes both in the same PR.
- The "What it receives" column was read from code on 2026-11-02.
- Region, DPA status and the date checked come only from each provider's console or contract. They are marked **Sid** until filled in, never guessed.
- The policy says app data is hosted and processed in the United States. Each row's region should confirm or correct that.

| Service | What it receives | Why | Region | DPA / terms accepted | Checked on | Notes |
|---|---|---|---|---|---|---|
| Railway (Postgres, Redis, backend hosting) | Everything in the database; backend logs | Hosting | Every production service (Fynora, Postgres, Redis, clamav, Alertmanager, Grafana, Fynora Tech) deploys to region key `sfo` (`railway status --json`, 2026-12-10). Railway's region docs list its California region as `us-west2` and do not list `sfo`, so the exact location is not established beyond the United States | **Sid** | 2026-12-10 (region only) | Security incident 2026-10-21; workstream 1. Log retention: the workspace is on the Pro plan; Railway's Logs page gives 30 days for Pro (one other Railway page says 90). No log forwarding is configured in the repository. Either figure is under the 180 days in the CERT-In directions, if those apply: a question for counsel |
| Cloudflare R2 | Statement files, encrypted by Fynora (AES-256-GCM) | File storage | **Sid** (location hint) | **Sid** | | |
| Cloudflare (Pages, edge) | IP address, request metadata for the website | Website hosting, edge security | Global edge | **Sid** | | |
| Firebase Authentication (Google) | Phone number, verification events | Phone verification | **Sid** | **Sid** | | Phone user deleted with the account (#2429) |
| Firebase Cloud Messaging (Google) | Device token, push content | Push notifications | **Sid** | **Sid** | | |
| Anthropic | Only when AI features are on: questions, account figures, hand-typed descriptions with names and identifiers hidden | Ask Fyn, AI insights, AI categories | **Sid** | Commercial terms read 2026-10-22: no training on inputs; 30-day deletion, up to 2 years if flagged. Whether the DPA was accepted in the console: **Sid** | 2026-10-22 (terms only) | What leaves is tested in `AiOutboundPayloadIT` |
| Resend | Email address, email content | Transactional email | **Sid** | **Sid** | | |
| TwoFactor | Verified phone number; amount, debit/credit and typed description of a hand-added transaction | SMS transaction alerts | India (Indian SMS provider); confirm: **Sid** | **Sid** | | |
| Sentry | Error details. Form contents, account identity and identifying URL parts are removed in the web and mobile apps. | Error reporting | **Sid** | **Sid** | | Retention: **Sid** |
| Expo (Expo Observe) | Mobile app only: startup and per-screen timings with screen names (route parameters removed on the device, `mobile/src/lib/observe.ts`); JavaScript errors and native crash reports, unscrubbed; device model, OS, device language, app version, IP address and the country Expo derives from it; at start-up, battery and network-type state and a request summary naming only the slowest request's host; a random per-installation identifier, not the account | Mobile performance and crash monitoring | **Sid** | **Sid**. No DPA to sign: processor terms are section 3.2 of Expo's Terms (GDPR-based, no mention of the DPDP Act). Questions sent to Expo 2026-12-10; no reply yet. | 2026-12-10 | **Switched off 2026-12-10**: nothing collected or sent until the checklist in docs/engineering/observability.md §18 is done; error reports will stay excluded when it is on. Added 2026-12-10. Retention: 3 calendar months, then deleted (Expo says deletion can run to 93 days; only per-app event counts are kept, for billing), per Expo's store-privacy-declarations guide, read 2026-12-10. The SDK's own iOS privacy manifest declares Crash Data, Performance Data, Other Diagnostic Data, Device ID and Product Interaction, none linked to the user and none for tracking; the App Store privacy label (published 2026-12-10) and Play data-safety form (sent for review 2026-12-10) declare the same, plus Coarse Location (App Store) and Approximate location (Play) for the derived country, which the manifest omits. While Observe is off, both declare more than the app collects; whether to withdraw those entries is a question for counsel. |
| Razorpay | Payment details entered in Razorpay's checkout; Fynora keeps the card network and last four digits | Web subscriptions | India; confirm: **Sid** | **Sid** | | Pre-debit renewal notices: not established |
| RevenueCat | Fynora account ID, store purchase events | App Store / Google Play subscriptions | **Sid** | **Sid** | | |
| Apple, Google (store billing, sign-in) | Purchase and sign-in data under their own terms | Store billing; Sign in with Apple / Google | — | Their own terms | | |
| Setu | Only if a bank is linked through Account Aggregator | AA connectivity | **Sid** | **Sid** | 2026-12-10 (code and production) | Needs an FIU licence Fynora does not hold. In code (2026-12-10): `SetuConsentGatewayImpl` and `SetuDataFetchGatewayImpl` are placeholders whose calls throw `UnsupportedOperationException`, and starting a link answers 503 "not available right now" unless Setu credentials are set. So this code cannot send anything to Setu or receive data from it. Web Settings still shows a "Bank Sync" tab whose button calls that link endpoint (`BankSyncPane.tsx`), so a user who presses it gets the 503 or, with credentials set, an error. Production, checked 2026-12-10 (variable names only, and read-only queries): the backend service has no Setu variables, so the gateway reports itself unconfigured; `account_aggregator_links` has no rows; no transaction has `source` `ACCOUNT_AGGREGATOR` or an `external_txn_id`; no account has `primary_source` `ACCOUNT_AGGREGATOR`. No customer data has come from or gone to Setu. The policy should say "planned" or drop Setu: counsel item. |
| Logo.dev | The user's IP address and browser/device details, plus a bank's or a listed merchant's web address | Logos | **Sid** | **Sid** | | |
| Google Fonts; Google and Apple sign-in scripts | IP address, browser details when loaded | Website fonts, sign-in buttons | **Sid** | Their own terms | | |
| ClamAV (self-hosted on Railway) | Uploaded files, for a virus scan | Upload safety | As Railway | — | | Runs in Fynora's own Railway project, not a third party |

## Transfer position (counsel)

- The DPDP Act allows transfers except to countries the Government restricts by notification.
- **Counsel to confirm:**
  - that no listed region is restricted
  - whether any sector rule (RBI, for payment data) adds a localisation duty for Razorpay or card data
