# Ask with a UPI QR card: technical design

Status: approved by Sid, 2026-12-10. **Architecture approved** (Option A, Sid and ChatGPT
review 12-10). **Release NOT approved** until the real-device payment tests in §7 pass.

## 1. Intent

Today, **Ask** shares a text message containing a bare `upi://pay` link. People in India expect a
UPI QR image instead: they save it and pay with "scan from gallery", or scan it live from the
user's phone.

Ask should hand over a **branded payment card**: a PNG with the QR, the amount, the user's name and
their UPI ID. It should also show the same card on screen for in-person payment.

This is an enhancement to People. It is **not** a payment system.

- **Goals:**
  - A self-contained card image.
  - In-person scanning.
  - Full, custom or no amount.
  - Copy actions as fallbacks.
  - Web, iOS and Android.
- **Non-goals:**
  - Payment confirmation, request history or reminders sent by Fynora.
  - A backend QR endpoint, storage or database tables.
  - Collect requests.
- **Anti-goals (a failure even if it works):**
  - The UPI ID or payload leaves the device as part of generating the QR.
  - A share is treated as a payment.
  - Universal compatibility is claimed without tests.
  - OTA updates are touched.

## 2. Facts this rests on (checked 12-10)

| Fact | Evidence |
|---|---|
| Ask lives on the Insights "Look at" card (web and phone). The Person page's **Share summary** carries the same link in text. | `LookAtCard.tsx:172`, `InsightsScreen.tsx:184`, `Person.tsx:117`, `PersonScreen.tsx:243` |
| The UPI ID is asked for once and saved on the server (`GET/PUT /people/preferences`). The app has no screen for changing it later. | `AskForMoney.tsx` (web and phone), `endpoints.ts` |
| OTA is off (FYN-01, #2780), and no 1.2.4 binary exists. A native module added now ships in the 1.2.4 store build with no extra version bump. | `app.config.ts:274`, memory |
| Expo SDK 58 lists `react-native-view-shot` **6.1.1** as supported. Its peers are `react-native >=0.80` and `react >=18` (we have 0.88.1 / 19). | `expo/bundledNativeModules.json`, npm |
| `qrcode` 1.5.4: its browser entry is pure JS, and `QRCode.create()` returns the module matrix. The web already has it, as a **devDependency**. | npm, `frontend/package.json:55` |
| The phone already has `react-native-svg`, `expo-sharing`, `expo-clipboard` and `expo-file-system`. | `mobile/package.json` |
| Google Pay caps payments **from a gallery QR** at ₹2,000. | Google Pay India help, "Send money" |
| Expo Observe sends errors **unscrubbed**. Sentry scrubs only URLs and request bodies. | `mobile/src/lib/monitoring.ts:149`, memory |

## 3. Approaches (decided)

- **A. Chosen.** The card is a real view (phone) or canvas (web), drawn from a JS QR matrix. The
  phone saves it as a PNG with `react-native-view-shot`.
  - Real fonts and any language, at the cost of one native module that ships in 1.2.4.
- **B. Pure-JS PNG.** Rejected: we would have to write our own text drawing, or share a bare QR.
  It ships no sooner, because OTA is off.
- **C. Server-drawn PNG.** Rejected: an extra network call, no offline use, and the payload
  travels over the API.

## 4. Dependency changes

| Where | Change |
|---|---|
| mobile | Add `react-native-view-shot` with `npx expo install` (resolves to 6.1.1). Add `qrcode` ^1.5.4 (JS only; the browser entry, so no `pngjs`). Keep `expo install --check` green. |
| frontend | Move `qrcode` (and `@types/qrcode`) from devDependencies to dependencies. Nothing new. |
| backend | None. |

**Not used:** `react-native-qrcode-svg`. It pulls in `text-encoding` and `prop-types` for about 40
lines we can draw ourselves with `react-native-svg`.

## 5. Design

### 5.1 One payload builder per app, the same rules on both

`upiPayUrl({ upiId, payeeName, amountPaise | null })`:

- `pa` is the UPI ID, checked against the existing `UPI_ID` pattern first, then URI-encoded.
- `pn` is the user's own name, or the part of the UPI ID before `@` when the account has none.
  URI-encoded.
- `am` is written from **integer paise** (`12575` becomes `125.75`) and **left out** for an
  amount-free card.
- `cu=INR`.
- Nothing else: no `mc`, `tr`, `tn`, `sign` or `orgid`.

It replaces the two `upiRequestUrl` copies. Callers keep the same link text in Share summary.

Golden tests on both apps assert the same strings for:

- a full amount;
- a decimal amount (₹125.75);
- no amount;
- a name with spaces, `&` and Devanagari;
- no name.

### 5.2 Ask sheet (replaces the immediate share)

Ask opens a sheet: a bottom sheet on the phone, a dialog on web. If no UPI ID is saved, the
existing UPI ID prompt comes first, then the sheet.

```
Ask Arjun                                          ✕
Owes you ₹1,250
( ● Full ₹1,250 )( Other amount )( Let them choose )
┌──────────── payment card (below) ────────────┐
└──────────────────────────────────────────────┘
[ Share QR ]                       ← primary
Copy UPI ID · Copy reminder · Copy UPI link
Saved images can pay only up to ₹2,000 in some apps (Google Pay). Above that, scanning live or
paying to the UPI ID works.                        ← only when amount > ₹2,000 or none
Change UPI ID
```

- **Other amount:** a rupee field, from ₹1 up to what is owed, paise allowed. The card updates as
  you type. The existing error copy style applies.
- **Let them choose:** no `am` in the QR. The card says "Amount: as agreed" and shows no figure.
- **The ₹2,000 notice** names Google Pay as the documented case and claims no rule for UPI as a
  whole. It shows when the amount is above ₹2,000, or when there is no amount.
- **Change UPI ID:** reuses the prompt. This adds the missing way to correct a wrong ID.
- **Copy reminder** text, with the card shared separately:
  "Hi, a reminder that ₹1,250 is still open between us. You can pay with the QR I've sent, or to
  meera.test@okbank." The no-amount version says "…the money still open between us…".
- **Copy UPI link** copies the `upi://` link.
- **Web without file sharing:** the primary button becomes **Download QR** (a PNG file).
- The sheet itself is the in-person view. The QR is drawn large enough to scan live, and on the
  phone the screen stays bright as it is (no brightness change).

### 5.3 The payment card

```
┌──────────────────────────────┐   portrait, 1080 × 1440 px when exported
│ fynora          Payment request
│
│            ₹1,250.00          │  amount first (or "Amount: as agreed")
│        Pay to Meera Test      │
│        meera.test@okbank      │
│   ┌──────────────────────┐    │
│   │  QR, black on white  │    │  ~720 px; 4-module quiet zone; level M;
│   │  no logo, no tint    │    │  whole-pixel modules, crisp edges
│   └──────────────────────┘    │
│ Scan or upload in any UPI app │
│ Check the name before you pay.│
│ 10 Dec 2026                   │  creation date: an old card is visibly old
└──────────────────────────────┘
```

- Fynora's tokens (cream and graphite) go **around** the QR only. The QR stays pure black on white.
- The card shows nothing else: no friend's name, no reason, no history, no balance breakdown, and
  no install link.

### 5.4 Rendering and export

- **Phone:**
  - A `PaymentCard` component draws the QR from `QRCode.create(url, { errorCorrectionLevel: 'M' })`
    as a single `react-native-svg` `<Path>` (one rect per dark module), using the theme fonts.
  - Share calls `captureRef(cardRef, { format: 'png', result: 'tmpfile', width: 1080, height: 1440 })`.
    It captures **only the card**, then calls `Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png' })`.
  - Cleanup: the file is not deleted on return, because the receiving app may still be reading it.
    The next time the sheet opens, the previous capture is released with `releaseCapture`.
- **Web:**
  - The same layout is drawn on a 1080×1440 `<canvas>`. The QR uses the same matrix (`fillRect`
    per module, no smoothing); text uses `ctx.font` after `document.fonts.ready`.
  - `canvas.toBlob`, then a `File('fynora-payment-request.png')`.
  - The blob is prepared when the sheet opens or the amount changes, so Share keeps the user's
    click activation.
  - `navigator.canShare({ files })` decides between Share and Download. On-screen preview: the same
    canvas, scaled down.
- **Offline:** everything is local once the UPI ID is known. The ID comes from the cached
  preferences query; when there is no cache and no network, the existing prompt shows.

### 5.5 Files expected to change

- **mobile:**
  - `components/people/AskForMoney.tsx`: the sheet, replacing the immediate `Share.share`.
  - New `components/people/PaymentCard.tsx` and `lib/upiPay.ts` (payload, paise, reminder text).
  - `screens/PersonScreen.tsx`: uses `upiPayUrl`.
  - `package.json` and `package-lock.json`.
  - Tests for each.
- **frontend:**
  - `components/people/AskForMoney.tsx`: the dialog.
  - New `components/people/PaymentCard.tsx` (canvas).
  - `lib/people.ts`: `upiPayUrl`.
  - `pages/Person.tsx`.
  - `package.json`.
  - Tests.
- **backend, admin portal:** none.

## 6. Security and privacy

- **Nothing new leaves the device:** no fetch, no upload, no third-party QR service. A test
  asserts that the sheet makes no network call apart from the existing preferences read.
- **Logs, crash reports and analytics:** the payload and UPI ID never appear in thrown error
  messages, `console` output or analytics. This matters because Observe ships errors unscrubbed.
  Capture and share failures report a fixed message ("Couldn't make the QR image"). A unit test
  checks that the error path carries no UPI ID.
- No fake merchant codes, references or signatures (§5.1).
- Generating or sharing a card changes nothing in the People ledger. Settling stays with the
  existing flows (Part 7b suggestions and the settle questions).
- OTA stays off. `app.config.ts` is untouched, apart from what `expo install` adds, if anything.
  `react-native-view-shot` has no config plugin.
- The card is not revocable once shared. The app never says otherwise.

## 7. Testing and acceptance

**Automated (CI):**

- Payload golden tests on both apps (§5.1).
- Paise rounding.
- Amount validation: 0, negative, above what's owed, and `1.005`.
- Reminder text for the amount and no-amount cases.
- The sheet's states: full, other, choose, the ₹2,000 notice at exactly 2000 (hidden) and 2000.01
  (shown), and no UPI ID leading to the prompt.
- The phone share path with `captureRef` and `shareAsync` mocked: card-only capture, and the
  sizes passed.
- Web: Share versus Download by `canShare`.
- No network call, and no UPI ID in error paths.
- The QR decodes back to the exact payload. Web: `jsqr` (already a dependency) on the canvas
  pixels. Phone: `qrcode` has no decoder, so a test asserts the phone matrix is identical to the web
  matrix for the same payload (same library and options), and the exported simulator PNG is decoded
  with `jsqr` by hand.
- Existing Ask, Share summary and Person tests stay green.

**By me (device and simulator), before calling it done:**

- iPhone simulator and the Android emulator: open the sheet, the three amount modes, Share sheet
  shows a PNG, Copy actions, Change UPI ID.
- Chrome: Share, or Download where file sharing isn't available.
- The exported PNG, sent through WhatsApp's compression (simulated by recompressing to JPEG at
  1600 px, quality 70), still decodes with `jsqr`.
- Android has not been run in earlier parts; this time it is part of the bar.

**Release gate, by Sid with real ₹1 payments.** These cannot be automated:

| | GPay | PhonePe | Paytm | BHIM |
|---|---|---|---|---|
| Live camera, fixed amount | | | | |
| Gallery, fixed amount | | | | |
| Gallery, no amount | | | | |
| After a WhatsApp forward | | | | |
| Warning shown? Amount editable? Name shown? | | | | |

Run on Android and iOS, with a long or Devanagari payee name, an amount in paise, and one amount
above ₹2,000 (expect the gallery block on GPay).

**If fixed-amount cards fail:** switch the default to "Let them choose" (a one-line default change)
and keep the amount printed on the card.

## 8. Decisions (Sid approved all three proposals, 2026-12-10)

1. **Where Ask lives.** Today it is only on the Insights "Look at" card. Proposal: also add
   **Ask** to the Person page (owed to you only), next to Share summary.
2. **Share summary.** It is a text message, so it keeps the `upi://` link as text. Proposal:
   unchanged apart from using `upiPayUrl`.
3. **Change UPI ID** lives in the Ask sheet only. Proposal: yes. A Settings entry is out of scope.

## 9. Left to the builder

- Exact spacing, font sizes and colours within the card, from the existing tokens.
- How the phone sheet is built: `AppModal` plus `GlassSurface`, as the prompt already does.
- Test file layout.
