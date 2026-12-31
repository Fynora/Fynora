# FYN-05: field encryption for transaction text (design, for decision)

**Status:** proposal, 2026-12-11. No encryption code ships with this document. Four decisions are
needed from the repository owner first (§9). Phase 3 does not start without an explicit yes.

**Finding.** Transaction rows are stored in clear text in Postgres. Narrations, payee names and ids,
reference numbers, notes and import evidence can be read by anyone holding a database copy or a
backup. Application encryption covers statement files, statement passwords, Gmail tokens, admin TOTP
secrets and device tokens today (the six `RekeyTargets` beans), all under one master key held in an
environment variable (`FINORA_ENCRYPTION_KEY`, ADR-009). That key is FYN-06.

**Direction agreed in the audit (option B):** encrypt the identifying text columns only. Amounts,
dates, category ids, account ids, direction and fingerprints stay in clear because every report,
budget, duplicate check and reconciliation adds them up in SQL. Exact-match lookups use a keyed hash
("blind index"). Free-text search moves into the application, over the user's own decrypted rows.

---

## 1. How the evidence was gathered

Every claim below comes from one of these. Nothing in production was read or touched.

| Instrument | What it gave |
|---|---|
| All 341 Flyway migrations (`V1`–`V369`) applied in version order to a throwaway local `postgres:16-alpine`, the same image the integration tests use | The real current schema: 156 tables, 518 text / varchar / jsonb / bytea / array columns, every index (`pg_indexes`) |
| `grep` over `backend/src/main/java` for every SQL string (JPQL `@Query`, native queries, `JdbcTemplate`) naming a candidate column | Every SQL filter, sort, join, `LIKE`, `GROUP BY` and `ON CONFLICT` on those columns (§3) |
| `grep` for entity getters and setters | Which Java classes read and write each field (Appendix A) |
| `graphify query_graph` | Starting map only. The graph was built 95 days ago (commit `cf4fdf2`), so every hit was re-read in current source |
| A Java probe with the same cipher settings as `EncryptionService` (AES-256-GCM, 12-byte IV, 128-bit tag), JDK 25, Apple M5 | Cost of decrypting and searching N narrations in memory (§4) |
| 600,000 synthetic rows in the local Postgres (one user with 100,000, one with 10,000, one with 1,000), timed with `\timing` | Cost of today's `LIKE` query compared with fetching all of a user's encrypted rows (§4) |
| AWS Price List API (`pricing.us-east-1.amazonaws.com/offers/v1.0/aws/awskms/current/<region>/index.json`, published 2026-12-10) and `cloud.google.com/kms/pricing`, both fetched 2026-12-11 | Key-service prices (§7) |

All probe data was synthetic. No real narration, name or id appears in this document.

---

## 2. Inventory: which columns hold identifying text

"Identifying" means the value can name a person, a payee, an account or a payment. Columns holding
codes, statuses, enum names, hashes or ids are left out (the full 518-column list was reviewed).

### 2.1 Transaction rows

| Column | Holds | SQL use today (§3 has detail) |
|---|---|---|
| `transactions.description` (varchar 500) | The bank narration: payee name, UPI id, reference numbers | `LIKE` keyword search; exact match in duplicate checks; one `LIKE '%bank%cred%'`; regex in three cleanup sweeps; admin rule preview `LIKE` across all users |
| `transactions.merchant` (varchar 255) | Display payee name, taken from the narration | `LIKE` keyword search; `lower(merchant) = lower(?)` in split repeats; regex in a cleanup sweep |
| `transactions.notes` (text) | User's free-text note | None |
| `transactions.counterparty_key` (varchar 120) | Payee identity: `vpa:<UPI local part>` (a UPI id may be a mobile number), `masked:…`, `cut:…` or `name:<token>` (`CounterpartyIdentity`) | Equality and `IN` in 20 places in `TransactionRepository` alone; index `(user_id, counterparty_key)`; joined to the people tables |
| `transactions.reference_number` (varchar 64) | Bank / UPI reference | Read back by a native statement-row query; compared in Java by reconciliation |
| `transactions.external_txn_id` (varchar 255) | Provider's id (Account Aggregator) | `existsByAccountIdAndExternalTxnId`; index `(account_id, external_txn_id)` |
| `transactions.tags` (text[]) | User tags | None in SQL |
| `transactions.idempotency_key` (varchar 255) | Client-made key | Unique index; not identifying, **keep clear** |
| `transactions.transaction_fingerprint` | Hash | Index; **keep clear** (agreed) |
| `transactions.reconciliation_explanation` (jsonb) | Booleans and numbers only (`ReconciliationExplanation`: `sameAccount`, `amountDifference` …) | **Keep clear** |
| `statement_import_excluded_rows.description` (varchar 500) | Narration of a row left out of an import | None |

### 2.2 Payee and people tables (all keyed by a counterparty key)

| Column | SQL use |
|---|---|
| `person_settings.person_key`, `.display_name` | Unique `(user_id, person_key)`; `display_name` is `LIKE`-searched by transaction search |
| `payee_joins.payee_key`, `.main_key` | Unique `(user_id, payee_key)`; index `(user_id, main_key)`; bulk `UPDATE … WHERE payee_key = ?` (`PayeeKeyCarry`) |
| `payment_people.person_key`, `split_parts.person_key`, `split_repeat_parts.person_key`, `loan_entries.person_key`, `person_relationship_filings.person_key` | Index `(user_id, person_key)`; `UNION` of person keys (`PeopleService`); bulk re-key updates |
| `split_rules.sender_key`, `.bill_payee_key`, `.bill_merchant`; `split_repeats.bill_payee_key`, `.bill_merchant` | Bulk re-key updates; `bill_merchant` compared to `transactions.merchant` |
| `user_counterparty_answers.counterparty_key`, `sender_inflow_rules.counterparty_key`, `user_merchant_category_resolution.counterparty_key` | Unique `(user_id, counterparty_key[, direction])` |
| `people_preferences.own_upi_id` | Upsert by `user_id` only |
| `relationship_identifiers.identifier_value` (account numbers / UPI ids of the user's own relationships) | Index on the value |
| `category_rules.comparison_value`, `.payee_aliases` (user payee rules) | Unique `(user_id, lower(comparison_value))` for `PAYEE` rules |
| `merchant_category_map.normalized_desc`, `merchant_aliases.normalized_alias`, `recurring_dismissals.merchant`, `merchants.canonical_name` (per-user `TEMPORARY` merchants) | Unique per user on the value |
| `notifications.params` (jsonb) | People reminders store `personKey` here (`PeoplePushNotifier.sendReminder`) |

**Cross-user tables.** `shared_merchant_category`, `counterparty_category_observation`,
`shared_merchant_category_ai_suggestion` and `merchant_understanding` are keyed by counterparty key
across all users and grouped in SQL (`GROUP BY o.counterparty_key, o.direction`, retention sweep).
They only accept business and financial-institution keys: `SharedCorpusService.isEligible` requires
`CounterpartyType.BUSINESS` or `FINANCIAL_INSTITUTION` and `identifiesOnePayee`. They hold no person
keys, but `counterparty_category_observation` links a `user_id` to the businesses that user corrected.

### 2.3 Accounts and identity

| Column | SQL use |
|---|---|
| `accounts.account_holder_name`, `.branch_name`, `.ifsc_code`, `.name` | `LIKE`-searched by transaction search |
| `accounts.account_number_masked` | Already masked; none |
| `statement_imports.extracted_holder_name` | None |
| `users.full_name`, `.email`, `.phone_number` | Login lookups (`uq_users_email_scope` on `lower(email)`, `uq_users_phone_scope`) |

`users` is identity, not transaction text. It needs its own blind index for login and is **out of scope
for FYN-05** (listed as a follow-up in §10).

### 2.4 Import evidence and held statements

| Column | Holds | SQL use |
|---|---|---|
| `import_sessions.staged_rows_json`, `.detected_account_json`, `.credit_card_summary_json`, `.sections_json`, `.verification_report_json`, `.unparseable_summary_json`, `.layout_metadata_json` | Jackson-serialised staged rows (`ImportSessionService` line 358) and account details. `file_content` next to it is already encrypted | None in SQL |
| `import_sessions.encrypted_review_answers` (V398) | The person's unfinished answers on the import check screen: categories, new account name and amounts as typed | None. Encrypted from the start with `RowEncryptor`; there is no readable copy |
| `statement_imports.unparseable_summary_json`, `.layout_metadata_json` | Same kind | None |
| `statement_analysis_sessions.table_headers_json`, `.unanchored_reasons_json`, `.failure_detail` | Header text, reasons | None |
| `import_verification_findings.details_json` | Per-rule detail | None |
| `held_statements.trigger_summary`, `.engineer_notes`, `.root_cause`, `.ai_suggested_diagnosis`; `held_statement_events.notes` | Team notes on a held statement | None |
| `import_jobs.file_name`, `statement_imports.file_name`, `import_sessions.file_name`, `statement_analysis_sessions.file_name` | Uploaded file name (can contain a name) | None |

### 2.5 AI, chat, notifications, timeline, support

| Column | SQL use |
|---|---|
| `chat_messages.content`, `.tool_calls_json`; `chat_conversations.title` | Ordered by `(conversation_id, created_at)` only |
| `ai_audit_log.tool_inputs`, `.tool_outputs` (written by `FynChatOrchestrationService`) | None on content |
| `ai_insight_texts.text`, `.sheet`, `.row_order`, `.subject` | `subject` is in a unique key |
| `notifications.title`, `.message`, `.params` | `notification_key` is unique (keys never name a person, by design) |
| `timeline_events.title`, `.detail` | None on content |
| `support_tickets.subject`, `.description`; `support_ticket_internal_notes.note`; `feedback_entries.message`; `subscription_exit_surveys.comment` | None on content |
| `quick_notes.words` (V402, added after the inventory date: the person's own words beside an amount; blanked when the note is removed) | None on content |

### 2.6 What is not a database column but matters

- **Redis**: `FynGetRecentTransactionsSummaryTool` and two other Fyn tools cache results for 30 s
  (`CacheConfig.FYN_TOOL_RESULT_CACHE`). Plain text, short-lived. Out of scope; noted.
- **Backups and WAL**: dropping a clear column does not remove the old values from existing backups
  or point-in-time recovery history. They age out with the backup retention, which is **not
  established** here (Railway setting). See §6.4.

---

## 3. What breaks, and how each use works after encryption

A JPA `AttributeConverter` encrypts on write and decrypts on read, so **Java code that reads entity
fields keeps working unchanged** (Appendix A: about 40 reader classes for `description` alone). What
breaks is SQL that looks inside the value. Every such use found:

| # | SQL use (file) | After encryption | How |
|---|---|---|---|
| S1 | Transaction keyword search: `LOWER(description) LIKE`, `LOWER(merchant) LIKE`, `person_settings.display_name LIKE`, account name / holder / branch / IFSC `LIKE` (`TransactionRepository.searchFromPlace`) | **In memory** | Run the same query without the keyword clause, read the user's rows in the list's sort order, decrypt, filter, stop when the page is full. Person names and accounts are a few rows per user, filtered in Java first, and their keys fed back as `IN` lists. Measured in §4 |
| S2 | Duplicate check: `LOWER(TRIM(description)) = LOWER(TRIM(:d))` with user + date + amount (3 queries, `findPotentialDuplicates*`) | **In memory** | Drop the description clause from SQL. The date + amount filter already narrows to a handful of rows; compare descriptions in Java. Same result, same index |
| S3 | `LOWER(description) LIKE '%bank%cred%'` (`findKeywordTransfersNamingABankCredBelowSuggestionVersion`) | **In memory** | Batch sweep already pages by suggestion version; filter the page in Java |
| S4 | Counterparty key equality / `IN` (20 places in `TransactionRepository` alone, index `(user_id, counterparty_key)`) and every `person_key`, `payee_key`, `main_key`, `sender_key`, `bill_payee_key` join | **Blind index** | Store `HMAC-SHA256(user blind-index key, normalised key)` in these columns instead of the key. Same equality, same indexes, same joins. Readable key kept encrypted next to it on `transactions` for display and for code that reads the prefix (`isStrong`, `identifiesOnePayee`) |
| S5 | `lower(t.merchant) = lower(?)` (`SplitRepeatService` line 190) | **Blind index** on `lower(merchant)`, or in memory over the user's rows | Owner's choice in §9 D2 |
| S6 | `existsByAccountIdAndExternalTxnId`, index `(account_id, external_txn_id)` | **Blind index** | HMAC column, same index shape |
| S7 | `reference_number` read by native `findStatementRowsIncludingDeleted` | **Decrypt in Java** | Only selected, never filtered |
| S8 | Unique keys on per-user names: `category_rules (user_id, lower(comparison_value))`, `merchant_category_map (user_id, normalized_desc)`, `merchant_aliases`, `recurring_dismissals`, `person_settings` | **Blind index** | Unique index moves to the HMAC column; `ON CONFLICT` targets it |
| S9 | `PayeeKeyCarry` bulk `UPDATE … SET person_key = ? WHERE person_key = ?` (9 tables) | **Blind index** | Same statements with HMAC values |
| S10 | Cleanup sweeps with SQL regex on narration: `TransactionNarrationCleanupSweepService`, `InterestLabelRecheckSweepService`, `MerchantRailNameSweepService`, `MerchantNobodyDetachSweepService` | **In memory, or retire** | Each is a one-off repair sweep (default mode `dry-run`). Either rewrite as Java filters over batches, or confirm finished and delete before phase 3 |
| S11 | Admin rule preview: `lower(t.description) LIKE` **across all users** (`AdminRulePreviewService`) | **Breaks by design** | With per-user keys the database can no longer answer "which narrations, platform-wide, contain this word". Options: preview over a bounded recent sample decrypted in Java, or drop the preview. §9 D3 |
| S12 | Shared corpus `GROUP BY counterparty_key` across users | **Keep clear** (recommended) or global blind index | Business keys only (§2.2). A per-user HMAC would break cross-user grouping; a global HMAC would work but hides little, since business ids are guessable. §9 D2 |
| S13 | Evidence JSON, held-statement notes, chat, AI logs, notifications, timeline, support text, file names | **Encrypt the whole value** | No SQL looks inside them |

Background jobs that read narrations in Java (categorisation suggestions, counterparty back-fill,
reconciliation, AI sort, Gmail matching, Account Aggregator diff) keep working, because they load
entities. They do need the user's data key, so the backend must be able to unlock any user's key at
any time. That is a real limit of option B (§8).

---

## 4. Measurements

### 4.1 Decrypt + search in memory (CPU only)

Synthetic narrations of 40–120 characters, AES-256-GCM exactly as `EncryptionService` does it,
lower-case + `contains`. Best of five measured passes after three warm-up passes.

| Rows | Decrypt + filter | Per row |
|---:|---:|---:|
| 1,000 | 3.6 ms | 3.6 µs (JIT not warm) |
| 10,000 | 9.2 ms | 0.92 µs |
| 50,000 | 45.9 ms | 0.92 µs |
| 100,000 | 90.8 ms | 0.91 µs |

HMAC-SHA256 for blind indexes: 100,000 values in 8.3 ms.

### 4.2 Database side

Synthetic table, index `(user_id, txn_date DESC)` as on `transactions`, 600,000 rows. Times from
`psql \timing`, five runs each, output discarded.

| User's rows | Today: `LIKE` + first 50 matches | After: fetch all of the user's encrypted rows |
|---:|---:|---:|
| 100,000 | 19–29 ms | 38–64 ms |
| 10,000 | 3.8–13 ms | 3.3–10 ms |
| 1,000 | 1.1–1.9 ms | 1.2–1.5 ms |

**Today's search is already a full scan of the user's rows**: no migration creates `pg_trgm` or any
text-search index on these columns (`grep` over `db/migration`, and `pg_indexes` above). So
encryption changes the constant, not the shape. Worst case measured: about 155 ms (64 + 91) for a user with 100,000 rows, before network
and JDBC mapping.

### 4.3 Not established

- **Rows per user in production.** Not read (production is off limits). The budget below covers up
  to 100,000 rows. The owner can check with one read-only aggregate that returns counts only, for
  example the 50th / 95th / 100th percentile of `count(*)` per `user_id` on `transactions`.
- **Railway CPU speed** compared with the M5. The phase 3 PR must re-measure on staging.
- **Hibernate overhead** for loading full entities rather than `(id, ciphertext)` projections. The
  in-memory search should use a projection; its cost is measured in that PR.
- **Memory**: about 100,000 × 200 bytes ≈ 20 MB held briefly per search for the largest user is an
  estimate, not a measurement.
- **Key-service latency from Railway.** Not measured (needs an account). Designed off the hot path (§7.3).

### 4.4 Performance budget (proposed)

| Path | Budget (server time, p95) | Gate |
|---|---|---|
| Transaction search with a keyword, user ≤ 100,000 rows | ≤ 300 ms | Staging measurement in the phase 3 PR; stop and redesign (per-user decrypted cache or search on the phone) if over |
| Transaction list without keyword | No more than +10 % against today | Same |
| Import of one statement (encrypt every row) | No more than +5 % | Corpus run timing (§6.3) |
| Key-service calls on the request path | Zero in the steady state | Code review: data keys are cached |

---

## 5. Key design

```
Key service (KMS)          one "root" key per purpose, never leaves the KMS
  └─ wraps → master keys    loaded once at boot: ROW, BLIND, FILE, TOKEN
       └─ wrap → user keys  one random data key per user per purpose, stored wrapped in user_data_keys
            └─ encrypt → values (AES-256-GCM, fresh IV, AAD = table.column:row id)
```

- **Envelope.** The KMS unwraps the master keys at boot. User data keys are wrapped locally by those
  masters, so opening a user's key costs a local AES operation, not a network call. This is cheaper
  and faster than one KMS call per user, at the price of losing a per-user line in the KMS audit log.
  The alternative (each user key wrapped by the KMS directly) is compared in §7.3.
- **Separate blind-index key.** Blind indexes use HMAC-SHA256 under a per-user key derived from the
  BLIND master, kept separate from the ROW key. Knowing one blind-index value does not help decrypt
  anything, and the HMAC key can rotate on its own.
- **AAD binding.** Each ciphertext is bound to its table, column and row id, so a ciphertext copied
  into another row or another user's row fails to decrypt instead of showing the wrong person's data.
  The current `EncryptionService` has no AAD; the row variant adds it.
- **Crypto-deletion.** Deleting a user's rows in `user_data_keys` makes every copy of their encrypted
  values unreadable, including old backups, once no backup still holds that key row. That needs the
  key table's history to age out too, so the same backup-retention question applies (§6.4).
- **Storage format.** One `text` column per encrypted field: `<format version>:<key id>:<base64>`.
  This keeps rotation incremental (ADR-009) and avoids a second key-id column per field.
- **Rotation.** Master: rewrap `user_data_keys` (small table). User key: background re-encrypt using
  the existing `EncryptionRekeyService` pattern.

---

## 6. Phase plan

Each line is one pull request. Each PR is reviewed and approved by the owner before merge.

### Phase 1: master key into a key service (no schema change)

| PR | Ships |
|---|---|
| 1a | `KmsKeyProvider` implementing `KeyProvider`: at boot, calls the KMS to decrypt a wrapped copy of the current master key held in a new variable; falls back to nothing (refuses to boot in prod). Off by default. Probe that logs the KMS round-trip time at boot |
| 1b | Ops runbook update (`encryption-key-management.md`): create the KMS key, wrap the existing key, set variables, switch on, remove the clear `FINORA_ENCRYPTION_KEY`. No data is re-encrypted: the key is the same, only where it is held changes |

Honest limit: on Railway the KMS credentials are themselves environment variables. A leak of every
variable still leaks the means to unwrap. What phase 1 does buy: the key can be cut off in one action
(disable the KMS key or the credential) without touching data; every unwrap is logged; and a leaked
database plus a leaked *old* variable snapshot is no longer enough once the clear key is removed.

### Phase 2: per-user data keys for what is already encrypted

| PR | Ships |
|---|---|
| 2a | `user_data_keys` table (migration), `UserKeyService` (create on first use, cache, wrap under master), AAD-aware row encryptor. No callers yet |
| 2b | Statement passwords, Gmail tokens, device tokens, staged statement bytes and stored statement files move to user keys, through the existing rekey sweep (`RekeyTargets`). Admin TOTP secrets stay under the master (they are not user data) |
| 2c | Account deletion deletes the user's key rows; purge-sweep test proves their values no longer decrypt |

**2a as built (owner's yes 2026-12-12, migration V371).** One purpose so far, `ROW`. Each customer key
is wrapped by the existing master (`EncryptionService`, today the Cloud KMS-held `v2`), not by a
separate per-purpose master as §5 sketches: separate ROW / BLIND / FILE / TOKEN masters are not built,
and would be added when phase 4 needs the BLIND purpose. Because the wrapped key sits beside an
`encryption_key_id`, a master rotation rewraps `user_data_keys` through the ordinary re-key sweep
(`RekeyTargets#userDataKeyRekeyTarget`) without touching anything the customer key encrypted.
A customer's first key is committed in its own transaction before use, so a caller's rollback cannot
leave a server holding a key the table does not; the cost is that the first key cannot be created in
the same transaction that creates the customer. Stored form: `r1:<key version>:<base64>`, AAD
`finora/row/r1|<customer id>|<context>`.

**Correction (2026-12-12).** The 2a pull request and V371's comment say deleting a customer deletes
their keys by `ON DELETE CASCADE`. It does not: account deletion anonymizes the `users` row and never
deletes it, so that cascade never fires. The purge now deletes the keys itself
(`UserKeyService#deleteKeysOf`, shipped with 3a's first group, before any key could exist).

### Phase 3: encrypt the transaction text columns (the risky phase; needs an explicit yes)

| PR | Ships |
|---|---|
| 3a | Migration adds `*_enc` columns beside each chosen column. Dual-write behind a flag: every write fills both. Reads still use clear. Rollback: flag off |
| 3b | Backfill sweep: per user, in keyset batches, encrypts existing rows; a verifier decrypts every written value and compares with the clear column; mismatches counted and reported, must be zero. Resumable and re-runnable |
| 3c | Code changes for S1–S3, S5, S7, S10, S11 (in-memory search, duplicate compare, sweeps). Reads switch to `*_enc` behind a second flag, with shadow comparison against clear for one release. Rollback: flag off |
| 3d | Stop writing clear columns; set them to NULL in batches. Rollback: a reverse sweep rewrites clear from `*_enc` (keys still exist) |
| 3e | Drop the clear columns, then rewrite the table (`VACUUM FULL` or `pg_repack`) so old values leave the live data files. Only after the owner's yes and a set waiting period (§9 D4). No rollback except restore |

**3a, first group, as built (2026-12-12, migration V372).** Encrypted copies for
`import_sessions` (staged rows, detected account, sections, layout metadata, card summary,
verification report), `statement_imports` (layout metadata) and `held_statements` (trigger summary,
engineer notes, root cause, suggested diagnosis). A field marked `@EncryptedCopyOf` is filled by
`EncryptedCopyWriter` as the row is saved, so every save is covered without touching its caller.

- Switch: `FINORA_ROW_ENCRYPTION_TABLES`, a comma-separated list of tables, empty by default.
- A copy is right or it is null. A changed value rewrites its copy, or clears it when the table is
  switched off. If encryption fails the copy is null, an error is logged and the customer's save goes on.
- Rows saved before the switch get no copy until the backfill (3b).
- A build older than V372 changes a clear value without knowing its copy. After a rollback to one (or
  while one is still serving during a deploy) copies can be out of date. So switch a table on only once
  the new build is the only one running, and 3b must compare every existing copy with its clear value,
  not only fill the missing ones.
- At most two first keys are created at once, because each needs a second database connection. A save
  that cannot get a turn in half a second goes on without its copy.
- Not included: `unparseable_summary_json` on both tables. §2.4 listed it, but it holds only counts,
  reasons and column shapes, never a cell value (`UnparseableRowSummary`, V282), so there is nothing to
  encrypt.

**3a, rest of the import group, as built (2026-12-12, migration V373).** The uploaded file's name
(`import_sessions`, `statement_imports`, `import_jobs`, `statement_analysis_sessions`),
`statement_analysis_sessions.failure_detail` and `.table_headers_json`, `import_jobs.last_error` (missing
from §2.4; it can quote the statement) and `held_statement_events.notes`. Same switch and rules.

- `held_statement_events` gained `user_id`, the customer whose key encrypts the note. V373 fills it for
  existing rows; an older build serving during the deploy leaves it null, so 3b fills it again.
- Not included: `import_verification_findings.details_json` (rebuilt from named keys before it is saved:
  counts, positions and our own codes) and `statement_analysis_sessions.unanchored_reasons_json` (counts
  by reason code and value shape). Neither holds a value from the statement.
- A row that belongs to no customer (`statement_analysis_sessions.user_id` null) gets no copy: there is no
  key. 3d must decide what happens to such clear text before it removes any.
- 3b must skip deleted accounts and deleted statements (`file_name` is then the placeholder), so it does
  not create a key for a customer whose keys were just deleted.

Order inside phase 3: evidence JSON and held-statement text first (S13: no SQL, lowest risk), then
`notes`, `tags`, `reference_number`, `external_txn_id`, then `description` and `merchant` (S1–S3,
S10, S11), with counterparty keys last in phase 4.

### Phase 4: blind indexes and removal of clear-text lookups

| PR | Ships |
|---|---|
| 4a | Blind-index columns for counterparty keys and the per-user unique names (S4, S6, S8, S9), dual-written and back-filled like 3a–3b; unique indexes created on the new columns |
| 4b | Queries switch to the HMAC columns; readable keys kept only encrypted |
| 4c | Clear key columns dropped (same rules as 3e) |

### 6.1 Migrations

Version numbers are picked at PR time after `git fetch` and a fresh listing of
`db/migration` (CLAUDE.md rule: three past collisions). Every migration in phases 3–4 is additive
until the drop PRs. No existing migration is edited.

### 6.2 Backfill safety

- Batches of a few hundred rows, keyset by `(user_id, id)`, one transaction per batch, `version`
  column respected so a user edit during the sweep is not overwritten (the
  `TransactionNarrationCleanupSweepService` `IS NOT DISTINCT FROM` guard is the model).
- Dry-run mode by default; apply mode by configuration, like the existing sweeps.
- Progress and mismatch counts in the background-jobs health page (`observability/jobs/BackgroundJobStatus`).

### 6.3 Value-level before / after check over the statement corpus (phase 3)

A green test suite is not evidence here (CLAUDE.md). The check:

1. On the commit before 3a, import every corpus statement into a fresh local database through the
   normal import path (`scripts/corpus-run.py` drives the pipeline; the corpus stays outside the
   repository). Export every stored row as `(statement, row_ordinal, txn_date, amount, txn_type,
   description, merchant, counterparty_key, reference_number, notes, tags, category_id)` through
   the application's read path (the data-export service), sorted.
2. Repeat on the phase 3 build with encryption on, same corpus, same order.
3. The two exports must be **byte-identical**. Any difference is investigated row by row before
   anything merges.
4. Dump the phase 3 database with `pg_dump` and search it for a sample of known narration fragments
   from step 1: **zero hits** in the encrypted columns.
5. Run the backfill path too: import on the old build, upgrade, back-fill, export, compare with step 1.
6. Re-run the categorisation, duplicate and reconciliation outcomes (category per row, duplicate
   flags, transfer pairs) as part of the step-1 tuple, so a change in those is caught as a value.

### 6.4 Backups

Clear values stay in Railway backups and point-in-time history until they age out. The retention
period is **not established**. FYN-05 is only fully closed for backups once the oldest backup
predates step 3e. The owner should confirm the retention and whether old backups can be shortened.

---

## 7. Key service options (phases 1–2)

Railway has no native key service. The backend runs in Railway region `sfo` (US West, per
`docs/security/privacy/vendor-register.md`, 2026-12-10).

### 7.1 Prices (official sources, fetched 2026-12-11)

| | AWS KMS | GCP Cloud KMS |
|---|---|---|
| Symmetric key, software | $1 per key per month (prorated hourly). First and second rotation each add $1/month, capped | $0.06 per key version per month ($0.000082192 per hour) |
| Symmetric key, HSM-backed | Not separately priced on the page read (CloudHSM key stores cost extra) | $1.00 per key version per month ($0.001369863 per hour) |
| Requests | $0.03 per 10,000 symmetric requests (Mumbai, N. California and Oregon all the same) | $0.03 per 10,000 cryptographic operations |
| Free allowance | 20,000 requests per month, all regions | Only for keys made with Cloud KMS Autokey, within limits |
| Source | AWS Price List API, files published 2026-12-10 | `cloud.google.com/kms/pricing` |

**What it costs us (estimate).** Four keys (ROW, BLIND, FILE, TOKEN), local user-key wrapping (§5):
requests are about one unwrap per key per backend boot, well under any free allowance.

- AWS: 4 × $1 = **about $4/month**.
- GCP software keys: 4 × $0.06 = **about $0.24/month**; HSM keys: **about $4/month**.

If instead every user key is wrapped by the KMS directly, requests grow with active users:
roughly `active users × cache misses per day × 30`. For example 1,000 daily users with one miss
each is 30,000 requests a month: about $0.03 on AWS after its 20,000 free requests, about $0.09 on GCP. Cost is not the deciding factor.

### 7.2 Operations

| | AWS KMS | GCP Cloud KMS |
|---|---|---|
| Setup | AWS account, one key per purpose, an IAM user limited to `kms:Decrypt` on those keys | Google Cloud project, key ring + keys, a service account with `cryptoKeyDecrypter` |
| Credential on Railway | Access key id + secret as variables | Service-account JSON as a variable |
| Audit log | CloudTrail records KMS calls. Its own price was not checked here | Cloud Audit Logs; data-access logging for KMS has to be switched on. Its price was not checked here |
| Already used by Fynora | Not checked whether an AWS account exists | A Google service-account credential is already in use (`GOOGLE_APPLICATION_CREDENTIALS`, ADR-009); likely one less vendor |

### 7.3 Latency

Not measured from Railway (needs an account; PR 1a adds a boot-time probe). Design keeps the KMS
off the request path: the master keys are unwrapped once at boot and user keys are unwrapped locally.
Choosing a key region near US West keeps boot calls short. Choosing an India region (`ap-south-1`,
`asia-south1`) may matter for data-protection posture, at the cost of a longer boot call; the
database itself is already in the US.

### 7.4 Recommendation

GCP Cloud KMS with software keys, region near the backend, local user-key wrapping. Reasons: lowest
cost, the Google Cloud relationship already exists, and cost and latency are the same order on both.
AWS KMS is an equal technical choice if the owner prefers to keep keys away from the Google account
that also holds the sign-in configuration. **Owner decided GCP Cloud KMS on 2026-12-11** (§9 D1).

---

## 8. What this does and does not protect

| Threat | Today | After phases 1–4 |
|---|---|---|
| Stolen database copy or backup | Every narration, payee and note readable | Only amounts, dates, categories, ids readable; text needs the KMS |
| Leak of environment variables only (as feared on 2026-10-21) | Exposes the master key | Exposes KMS credentials; key can be cut off and use is logged |
| Leak of variables **and** database | Everything | Still everything readable until the KMS credential is revoked |
| Compromised running backend | Everything | Everything (the backend must decrypt to work) |
| Deleted user in old backups | Readable until backups age out | Unreadable once their key rows are gone from backups too |

Free-text search across the platform (S11) and SQL regex repairs (S10) become impossible in SQL.
That is the intended cost.

---

## 9. Decisions needed from the owner

- **D1. Key service.** **Decided 2026-12-11 by the owner: GCP Cloud KMS.** Region decided the same day:
  **US West, near the backend**. The exact Google Cloud region is picked in PR 1a after checking
  Cloud KMS's published locations.
- **D2. Which columns.** Recommended: all of §2.1 except the keep-clear ones, the people and payee
  key columns in §2.2 as blind indexes, and §2.4–2.5 text as whole-value encryption. Choose:
  (a) shared business corpus (S12) stays clear (recommended) or global blind index;
  (b) `transactions.merchant` and `split_*.bill_merchant` as blind index (S5) or in-memory;
  (c) `accounts` holder name / branch / IFSC encrypted (search becomes in-memory) or left clear.
- **D3. Search trade-offs.** In-memory keyword search for the user (measured, within budget up to
  100,000 rows on a laptop); admin rule preview becomes a recent-sample preview or is removed;
  the four regex repair sweeps are rewritten in Java or retired.
- **D4. Phase 3 go-ahead**, the waiting period between 3d and 3e, and confirmation of backup retention.

---

## 10. Follow-ups outside FYN-05

- `users.email` / `phone_number` / `full_name` encryption needs blind indexes for login: its own design.
- `ADR-009` and `encryption-key-management.md` still say "nothing is encrypted yet" / "no caller".
  They are out of date (six encrypted columns exist) and should be corrected when phase 1 lands.
- Fyn tool result cache in Redis (30 s, plain text).

---

## Appendix A. Java readers and writers (entity accessors, file level)

Counts of files calling the getter / setter (`grep -rl` over `backend/src/main/java`, 2026-12-11).
Getter names are shared with some DTOs, so these are upper bounds. With a JPA converter none of
these readers changes.

| Field | Files reading | Files writing |
|---|---:|---:|
| `description` | 41 | 6 (`ImportService`, `StatementRefreshService`, `TransactionService`, `AccountAggregatorTransactionDiffService`; `RoleService` and `SupportTicketService` are other entities) |
| `merchant` | 19 | 3 (`ImportService`, `StatementRefreshService`, `TransactionService`) |
| `notes` | 4 | 1 (`TransactionService`) |
| `counterpartyKey` | 35 | 1 entity setter call (`SharedCorpusService`); transactions are keyed by JPQL updates (`applyCounterpartyTyping`, `rekeyCustomerTyped`) |
| `referenceNumber` | 3 | 3 |
| `tags` | 4 | 2 |

Features that consume these fields (from the reader list): categorisation
(`CategorizationService`, `CategorySuggestionSweepService`, `QuickSortService`, `AiSortService`),
duplicate detection (`DuplicateDetector`, `DuplicateIndex`), counterparty / payee keys
(`CounterpartyBackfillSweepService`, `PayeeJoinService`, `People*`), reconciliation
(`ReconciliationService`, `GmailReconciliationMatcher`, `AccountAggregatorTransactionDiffService`),
export (`DataExportService`), search (`TransactionService`), insights and reports (`InsightsService`,
`ReportService`, `AdvancedReportService`, `DashboardService`, `RecurringService`), and AI
(`AiSortService`, Fyn chat tools, `AiInsightRowSheetBuilder`).
