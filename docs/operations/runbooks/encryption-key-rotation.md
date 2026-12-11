# Rotating the encryption key

Use this when `FINORA_ENCRYPTION_KEY` may have been seen by someone it should not have been, or on a
schedule. It replaces the key that protects stored statement files, saved statement passwords, Gmail
connection tokens, admin two-step sign-in secrets and push notification tokens.

**Never paste a new value over `FINORA_ENCRYPTION_KEY`.** Everything already stored was locked with
the old value and records that it was. Overwriting it makes all of it unreadable: statements will
not open, Gmail connections break, admins cannot sign in. The steps below add a second key beside
the first, move everything across, and only then remove the first.

All variables are on the backend service in Railway. Every step is a variable change followed by
the redeploy Railway does by itself. Do them one at a time and wait for each deploy to be healthy
(`https://api.fynora.net/health` answers `"status":"UP"`) before the next.

## Before starting

- The build that contains this runbook is deployed.
- Pick a quiet hour. The job is safe to run under load, but a statement being imported at the moment
  its file is moved can fail and need re-uploading.
- Note the current key id. Unless a rotation has been done before, it is `v1` and the new one will
  be `v2`. For a later rotation, read `v1` below as "the current id" and `v2` as "the next one".

## 1. Add the new key (nothing uses it yet)

Generate it in your own terminal. Exactly 32 bytes; a longer value is rejected at startup.

```bash
openssl rand -base64 32
```

Add a variable:

| Name | Value |
|---|---|
| `FINORA_SECURITY_ENCRYPTION_KEYS_V2` | the value just generated |

After this deploy the backend can read both keys and still writes with the old one. This step is
separate so that, during the next deploy, the instance being replaced can already read what the new
instance writes.

## 2. Start writing with the new key

| Name | Value |
|---|---|
| `FINORA_ENCRYPTION_ACTIVE_KEY_ID` | `v2` |

New data is now locked with the new key. Old data is untouched and still readable.

## 3. Move the old data

| Name | Value |
|---|---|
| `APP_ENCRYPTION_REKEY_ENABLED` | `true` |

Every minute the backend moves a batch and writes one log line. In Railway logs, search for
`Encryption re-key`. While work remains the line reads like:

```
Encryption re-key: 25 value(s) moved this run, 0 failed. Still not under 'v2': {stored statement files={v1=412}, device_tokens.encrypted_token={v1=96}}
```

A stored file is moved by writing a new copy and deleting the old one an hour later, so that a
request already in progress can finish. Old copies waiting for that hour show as
`(old copy awaiting delete)`.

**This step is finished when the line no longer mentions `v1` and no longer mentions
`(old copy awaiting delete)`.** When nothing at all is left it reads:

```
Encryption re-key: 0 value(s) moved this run. Nothing is left under any key but 'v2'.
```

Two entries can stay in the line for good and do not stop you removing the old key:

- `(none)`: a value that was never encrypted.
- `(file missing from storage)`: a row that names a file the bucket does not have. No key can read
  it, old or new. Each one is also logged as `Re-key skipped a statement file that is missing from
  storage`.

Before a file's rows are pointed at its new copy, the job reads the new copy back from the bucket
and checks it decrypts to the same bytes. A file that fails any check is left exactly as it was and
counted under `failed`.

If the same `v1` count stays for more than ten minutes with a non-zero `failed`, stop here and look
at the warnings logged just before the line (`Re-key of ... failed`). They give the table and row
id, or the object key, never the content. Do not go on to step 4 while anything is under `v1`:
it would become unreadable.

## 4. Remove the old key

Only when step 3 is finished.

1. Add the variable below and wait for the deploy.

   | Name | Value |
   |---|---|
   | `FINORA_ENCRYPTION_RETIRED_KEY_IDS` | `v1` |

2. Check that things still work: open an old statement's original file, and sign in to the admin
   portal with an authenticator code. Search the logs of this deploy for `are retired, but values
   are still recorded under them`: the backend writes that error at startup if anything is still
   under `v1`. If either check fails, or that error appears for anything other than files missing
   from storage, delete `FINORA_ENCRYPTION_RETIRED_KEY_IDS` again; the old key is still in place and
   nothing is lost.
3. Delete `FINORA_ENCRYPTION_KEY`.
4. Set `APP_ENCRYPTION_REKEY_ENABLED` to `false`, or delete it.

Leave `FINORA_SECURITY_ENCRYPTION_KEYS_V2`, `FINORA_ENCRYPTION_ACTIVE_KEY_ID` and
`FINORA_ENCRYPTION_RETIRED_KEY_IDS` in place for good.

(Once the key is held in Cloud KMS, `FINORA_SECURITY_ENCRYPTION_KEYS_V2` is replaced by its wrapped
form and deleted: `docs/security/encryption-key-management.md` §8. Until then, leave it.)

The retired list is what allows step 3 of this section. Without it, deleting `FINORA_ENCRYPTION_KEY`
would make the backend refuse to start.

## What this does not reach

The old key still opens anything encrypted with it that sits outside the live database and bucket:

- **Database backups and point-in-time recovery.** They hold the old encrypted values until they age
  out of the retention period. Restoring one after step 4 brings back values the running backend
  cannot read, so keep the old key value in the password manager, marked retired, until the last
  backup taken before step 3 finished has expired.
- **Bucket object versions**, if versioning or a retention lock is ever switched on for the
  statements bucket. Deleting an object then leaves an old version behind.
- **Files in the bucket that no database row names.** An upload that failed half way, or a copy
  whose delete failed, can leave a file behind under the old key. The job finds files through the
  rows that name them, so it never sees these. Nothing in the product can open them either.
- **Copies someone already took.** Rotation stops the old key being useful against what is stored
  from now on. It cannot recall a copy made while the old key was current.

## Record it

Add a line to the open case in `personal-data-breach.md`, or to the security log, with the date each
step was done and the final log line from step 3.
