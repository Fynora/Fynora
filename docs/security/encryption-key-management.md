# Encryption key management

**Scope:** operating `FINORA_ENCRYPTION_KEY` — the key protecting third-party credentials at rest.
For *why* the design is what it is, see
[ADR-009](../architecture/adr/adr-009-sensitive-token-encryption.md); this document is what to do.

**Read this before the first integration stores a credential.** This key becomes a hard production
dependency the moment anything is encrypted under it, and its principal failure mode is
unrecoverable.

---

## 1. What this key protects

Third-party OAuth refresh tokens and, later, any credential Finora must present back to an external
provider (bank APIs, brokers, account aggregators). These are **live credentials to a user's
external account**, not merely records.

**What it does not protect:** user passwords and Finora's own session tokens. Those are hashed via
`TokenHasher` and are unaffected by anything in this document. If you find yourself reaching for
this key to protect a password, stop — see ADR-009's Context.

**The property this buys:** a stolen database dump is inert. Ciphertext without the key is
unusable, which is why the key must live somewhere the database backups do not (§6).

---

## 2. Creating a production key

```bash
openssl rand -base64 32
```

Must decode to **exactly 32 bytes** (AES-256). The application refuses to start otherwise —
including on a 16-byte value, which is a valid AES-128 key and would silently halve the strength if
unchecked.

Generate it on a trusted machine. Do not reuse a key between environments: a dev key that leaks
should never be able to decrypt production data.

---

## 3. Setting it in Railway

```
Railway → Finora Tech → Backend service → Variables

FINORA_ENCRYPTION_KEY = <the base64 value>
```

Then redeploy once and confirm the service starts. Two possible outcomes:

| Startup result | Meaning |
|---|---|
| Starts normally | Key is present, well-formed, and not the dev placeholder |
| `Refusing to start with the prod profile active…` naming `FINORA_ENCRYPTION_KEY` | Unset, or still the local-dev placeholder |
| `Encryption key 'v1' must decode to 32 bytes…` | Wrong length — regenerate per §2 |
| `Encryption key 'v1' is not valid base64` | Value was mangled in transit (line wrap, quotes) |

All four are startup-time. There is deliberately no path where a misconfigured key is discovered
later, at a user's first integration connect.

### Local development

Nothing to set. `application.yml` carries an obviously-fake placeholder so the test suite and local
runs work with no setup. That value is public, in git, identical for every developer, and protects
nothing — which is exactly why production refuses to boot on it.

---

## 4. If the key is lost

**Encrypted credentials cannot be recovered. There is no backdoor, and this is by design** — a key
that could be reconstructed would not be protecting anything.

What is and is not lost:

| Data | Status |
|---|---|
| Transactions, accounts, statements, budgets, goals | **Unaffected** — never encrypted with this key |
| User passwords and sessions | **Unaffected** — hashed, not encrypted |
| Stored OAuth refresh tokens | **Unrecoverable** |

### Recovery procedure

1. Generate a new key (§2) and set it in Railway (§3).
2. Mark every affected connection as needing reauthentication — the same
   `REAUTH_REQUIRED` state used when a provider revokes a token externally.
3. Notify affected users that they must reconnect the integration.
4. Do **not** attempt to decrypt old rows. They are noise now; delete or ignore them.

The user-visible cost is a reconnect, not lost financial data. That containment is deliberate:
Finora stores extracted fields, never the raw source material, so an unrecoverable token costs
future sync, not history.

---

## 5. Rotation

Supported by design: each ciphertext records the key id that wrote it, so old and new keys coexist
and rows re-encrypt incrementally instead of in one flag-day migration.

**Never exercised in production.** `rotate()` and the two-key path are unit-tested; no production
sweep exists, because nothing is encrypted yet. The first integration to store credentials should
ship the sweep alongside it, or rotation stays theoretical exactly until the emergency that needs it.

### Procedure

1. Generate a new key (§2).
2. Add it **alongside** the existing one, keeping the old entry:
   ```
   FINORA_ENCRYPTION_KEY        = <old key>     # keys.v1 — still needed to read existing rows
   FINORA_ENCRYPTION_KEY_V2     = <new key>     # keys.v2
   FINORA_ENCRYPTION_ACTIVE_KEY_ID = v2
   ```
   (`application.yml` currently wires only `v1`; adding a second entry is a config change that
   ships with the rotation.)
3. Deploy. New writes go under `v2`; existing `v1` rows keep decrypting.
4. Run the re-encryption sweep — `EncryptionService.rotate()` per row, which returns rows already on
   the active key untouched, so the sweep is safe to re-run.
5. Only once **no row references `v1`**, remove it.

**Removing the old key too early strands every row still written under it.** `keyById` fails loudly
rather than silently returning nothing, so this surfaces as a hard error rather than corrupted data
— but the data is still unreadable until the key is restored. Verify before removing.

---

## 6. Backups and suspected compromise

**Where the key lives matters more than whether it is backed up.** Keep a copy somewhere recoverable
(a password manager), because §4 is the alternative. But **never store it alongside database
backups** — a backup archive containing both the dump and the key is a plaintext credential store
with extra steps, and it forfeits the one property §1 buys.

On suspected compromise — leaked environment, compromised machine, departed contractor with Railway
access:

1. Rotate immediately (§5). Do not wait for a maintenance window.
2. Treat every stored third-party credential as exposed. Rotation re-encrypts them; it does not
   un-expose a value an attacker may already hold.
3. Force reauthentication of affected integrations, and revoke tokens provider-side where the
   provider supports it (Google's revoke endpoint, for Gmail).

Step 2 is the one people skip. Rotation protects future reads of the database; it does nothing about
a token already extracted.

---

## 7. Known gaps

Stated rather than implied, because both affect how much this document is worth:

- **The key lives in an environment variable** until §8 is done. A process-memory dump or a leaked
  Railway environment exposes it. After §8 the clear key is gone from Railway, but the Cloud KMS
  credential is itself a Railway variable, so a leak of *every* variable still needs §8.5 at once.
  The key is still in the backend's memory while it runs, as with any design where the application
  decrypts.
- **Rotation is untested against real data** (§5). The first credential-storing integration should
  fix that.

---

## 8. Holding the key in Cloud KMS (FYN-06)

**What changes:** where the key is kept. Today Railway holds the active key in clear. After this,
Railway holds only a *wrapped* copy (ciphertext from Google Cloud KMS) plus a credential that may
only unwrap it. The backend asks Cloud KMS to unwrap it once at startup and keeps it in memory.

**What does not change:** the key itself. Nothing stored is re-encrypted, and a rollback is setting
two variables back.

**What it buys:** the key can be cut off in one action without touching data (§8.5); every unwrap is
an audited call; and a database copy plus an old leaked copy of the variables no longer contains the
key once the clear variable is deleted.

**What it costs:** every backend start (each deploy, each crash restart) needs Cloud KMS to answer.
If Google's service or the network to it is down, a backend that is already running carries on, but
a new one refuses to start. Whether Railway then keeps the previous deployment serving has not been
tested on this project (`docs/operations/deployment/deployment-guide.md` says the same), so check
the service after any refused start. The unwrap makes 3 attempts at most and starts none after about
45 seconds; the Cloud KMS call in an attempt is capped at 10 s to connect plus 15 s to answer. The
access-token call to Google that precedes it uses the Google auth library's own timeouts, which this
project has not measured. `backend/railway.json` allows 100 seconds for the health check. §8.6 is the
way out if an outage lasts.

Decided 2026-12-11: Google Cloud KMS, region in the US West near the backend (design:
`docs/security/fyn-05-row-field-encryption-design.md` §7, §9). `us-west1` and `us-west2` are both
listed as Cloud KMS endpoints in Google's API reference. The commands below use `us-west2`; change
`LOCATION` if you choose the other.

### Which key, and which variable

Wrap the key that is **active now**, under **its own id**. Since the rotation of 2026-12-09
(`docs/operations/runbooks/personal-data-breach.md`), production runs on `v2`:
`FINORA_ENCRYPTION_ACTIVE_KEY_ID=v2`, the key is in `FINORA_SECURITY_ENCRYPTION_KEYS_V2`, `v1` is
retired and `FINORA_ENCRYPTION_KEY` is already deleted. Check those three in Railway before starting;
if they still say so, use the `v2` column.

| | Active id `v1` | Active id `v2` (production today) |
|---|---|---|
| Clear variable now | `FINORA_ENCRYPTION_KEY` | `FINORA_SECURITY_ENCRYPTION_KEYS_V2` |
| Wrapped variable to add | `FINORA_ENCRYPTION_KEY_WRAPPED` | `FINORA_SECURITY_ENCRYPTION_KMS_WRAPPEDKEYS_V2` |

For any other id `vN`, the same pattern with `VN`. Note `WRAPPEDKEYS` has no underscore inside it:
`…_KMS_WRAPPED_KEYS_V2` binds to nothing (`SecondKeyFromEnvironmentTest` pins both spellings). A
wrapped value under a retired id is ignored, and startup then refuses with a message naming the
variable for the active id.

### 8.1 Create the key (once, on a trusted machine with `gcloud` signed in as an owner)

```bash
PROJECT=<your Google Cloud project id>
LOCATION=us-west2
gcloud services enable cloudkms.googleapis.com --project="$PROJECT"
gcloud kms keyrings create finora --location="$LOCATION" --project="$PROJECT"
gcloud kms keys create master --keyring=finora --location="$LOCATION" --purpose=encryption --project="$PROJECT"
```

Do **not** turn on automatic rotation of this KMS key for now: the backend unwraps whatever version
wrapped the value, so rotation is safe, but it adds a monthly key-version charge and nothing yet
re-wraps under the new version.

### 8.2 A service account that can only decrypt with that key

```bash
gcloud iam service-accounts create finora-kms-decrypt --project="$PROJECT"
gcloud kms keys add-iam-policy-binding master --keyring=finora --location="$LOCATION" --project="$PROJECT" \
  --member="serviceAccount:finora-kms-decrypt@$PROJECT.iam.gserviceaccount.com" \
  --role="roles/cloudkms.cryptoKeyDecrypter"
gcloud iam service-accounts keys create kms-decrypt.json \
  --iam-account="finora-kms-decrypt@$PROJECT.iam.gserviceaccount.com"
base64 < kms-decrypt.json | tr -d '\n'     # this is FINORA_KMS_CREDENTIALS_BASE64
rm kms-decrypt.json
```

A separate account from the Firebase one (`GOOGLE_APPLICATION_CREDENTIALS`), with only the
decrypter role on only this key: a leak of the Firebase credential must not unwrap the master key.

### 8.3 Wrap the active key

```bash
read -rs FINORA_KEY      # paste the ACTIVE key's clear value (see the table); it is not shown or saved
printf '%s' "$FINORA_KEY" | base64 --decode \
  | gcloud kms encrypt --key=master --keyring=finora --location="$LOCATION" --project="$PROJECT" \
      --plaintext-file=- --ciphertext-file=- \
  | base64 | tr -d '\n'  # this is the wrapped variable's value
unset FINORA_KEY
```

Copy the value from Railway itself, not from memory or an older note: wrapping any other key would
make stored values unreadable. §8.4's first deploy catches that before anything depends on it.

### 8.4 Switch on, in two deploys

**Deploy 1: both forms set.** Add these, keeping the clear variable as it is (shown for `v2`):

```
FINORA_KMS_ENABLED                            = true
FINORA_KMS_KEY_NAME                           = projects/<project>/locations/us-west2/keyRings/finora/cryptoKeys/master
FINORA_KMS_CREDENTIALS_BASE64                 = <from 8.2>
FINORA_SECURITY_ENCRYPTION_KMS_WRAPPEDKEYS_V2 = <from 8.3>
```

| Startup result | Meaning |
|---|---|
| `Unwrapped encryption key 'v2' with Cloud KMS in N ms` then `Encryption key 'v2' matches its wrapped copy… Delete the clear variable` | Correct. Note N: it is the measured key-service latency from Railway |
| `…set both wrapped and in clear, and the key service returned a DIFFERENT key` | 8.3 wrapped the wrong key. Nothing was read or written; redo 8.3 |
| `…no wrapped key is configured for a key in use. The active key is 'v2': set …` | The wrapped value went into the wrong variable (often the retired `v1` one); use the one the message names |
| `Cloud KMS could not unwrap key 'v2': HTTP 403 PERMISSION_DENIED` | 8.2's role binding is missing, or the key name names another key |
| `Cloud KMS could not unwrap key 'v2': HTTP 400 …` | The wrapped value was not made with this key, or was mangled when pasted |
| `FINORA_KMS_KEY_NAME must have the form …` / `FINORA_KMS_CREDENTIALS_BASE64 …` | That variable is missing or malformed |

If the new deployment refuses to start, check that the service is still up (see "What it costs"),
fix the variable the message names, and redeploy.

**Deploy 2: clear key removed.** Make sure the clear value is in the password manager (§6), then
delete the clear variable from Railway (`FINORA_SECURITY_ENCRYPTION_KEYS_V2` for `v2`) and redeploy.
This overrides `encryption-key-rotation.md`'s "leave `…_KEYS_V2` in place for good", which was written
before the key could live anywhere else. Startup shows the "Unwrapped" line and no "matches" warning.
Leave `FINORA_ENCRYPTION_ACTIVE_KEY_ID` and `FINORA_ENCRYPTION_RETIRED_KEY_IDS` as they are.

### 8.5 Cutting the key off

The wrapped value and the credential are both Railway variables. A leak of **all** Railway variables
therefore still exposes the key (unwrap it with the credential): delete the service-account key in
Google Cloud at once, so the leaked credential stops working, then rotate (§5) and wrap the new key.

Disabling the KMS key version or every service-account key also stops the backend from starting at
its next deploy or restart; one already running keeps the key in memory. So that is a way to stop a
compromised backend from coming back with the key, not a way to keep serving. Do it only on purpose.

### 8.6 Rollback

Set `FINORA_KMS_ENABLED=false`, put the clear variable back from the password manager, redeploy.
The data never changed. The wrapped variable can stay; it is ignored while the switch is off.

### 8.7 Rotation with Cloud KMS on

§5 and `encryption-key-rotation.md` still apply. The new id can be added in clear
(`FINORA_SECURITY_ENCRYPTION_KEYS_V3`) or already wrapped (`FINORA_SECURITY_ENCRYPTION_KMS_WRAPPEDKEYS_V3`,
made as in 8.3); one id wrapped and another in clear is supported. Retiring the old id makes its
wrapped variable ignored, so it can be deleted with the clear one.

---

## Related

- [ADR-009: Encryption at Rest for Third-Party Credentials](../architecture/adr/adr-009-sensitive-token-encryption.md)
- [Secrets and IAM audit](secrets-and-iam-audit.md) — where every other credential lives
- `com.finora.security.crypto` — the implementation
