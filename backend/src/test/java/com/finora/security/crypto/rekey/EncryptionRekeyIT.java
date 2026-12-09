package com.finora.security.crypto.rekey;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.ImportJob;
import com.finora.entity.StatementImport;
import com.finora.entity.User;
import com.finora.imports.storage.ContentAddress;
import com.finora.imports.storage.FilesystemStatementStorage;
import com.finora.imports.storage.StatementContentService;
import com.finora.repository.AccountRepository;
import com.finora.repository.ImportJobRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.UserRepository;
import com.finora.security.crypto.CryptoProperties;
import com.finora.security.crypto.EncryptedBytes;
import com.finora.security.crypto.EncryptedValue;
import com.finora.security.crypto.EncryptionService;
import com.finora.security.crypto.EnvironmentKeyProvider;
import com.finora.security.crypto.KeyProvider;
import com.finora.security.crypto.rekey.ColumnRekeyTarget.Kind;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.Base64;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * A key rotation against real Postgres and real files on disk.
 *
 * <p>The services under test are built here with two keys rather than taken from the context, so
 * the suite's shared context keeps its single key and nothing another test wrote is ever moved to
 * a key that test's context cannot read. For the same reason the column tests use a table of their
 * own: the tables they would otherwise scan are shared by every integration test.
 */
class EncryptionRekeyIT extends AbstractIntegrationTest {

    private static final String SCRATCH = "rekey_it_scratch";
    private static final int WHOLE_TABLE = 100_000;

    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private StatementImportRepository statementImportRepository;
    @Autowired private ImportJobRepository importJobRepository;
    @Autowired private List<RekeyTarget> registeredTargets;
    @Autowired private List<ColumnRekeyTarget> registeredColumnTargets;

    @TempDir
    Path storageRoot;

    /** Writes under "old": what the system looked like before the rotation started. */
    private EncryptionService before;
    /** Writes under "new", can still read "old": the system during the rotation. */
    private EncryptionService during;
    private KeyProvider duringKeys;
    /** Has only "new": the system once the old key has been removed. */
    private EncryptionService after;

    private FilesystemStatementStorage storage;

    @BeforeEach
    void setUp() {
        String oldKey = randomKey();
        String newKey = randomKey();
        before = new EncryptionService(provider("old", Map.of("old", oldKey)));
        duringKeys = provider("new", Map.of("old", oldKey, "new", newKey));
        during = new EncryptionService(duringKeys);
        after = new EncryptionService(provider("new", Map.of("new", newKey)));
        storage = new FilesystemStatementStorage(storageRoot.toString());

        jdbc.execute("DROP TABLE IF EXISTS " + SCRATCH);
        jdbc.execute("CREATE TABLE " + SCRATCH
                + " (id UUID PRIMARY KEY, secret TEXT, blob BYTEA, key_id VARCHAR(64))");
    }

    /** Users this test made. Their rows are removed afterwards: the tables are shared by the whole
     *  suite, and a row left pointing into this test's temporary storage would be a file "missing
     *  from storage" to every later test that runs a re-key. */
    private final List<UUID> createdUsers = new java.util.ArrayList<>();

    @AfterEach
    void cleanUp() {
        jdbc.execute("DROP TABLE IF EXISTS " + SCRATCH);
        for (UUID userId : createdUsers) {
            jdbc.update("DELETE FROM statement_imports WHERE user_id = ?", userId);
            jdbc.update("DELETE FROM import_jobs WHERE user_id = ?", userId);
        }
        jdbc.update("DELETE FROM encryption_rekey_retired_objects");
    }

    // ── columns ──────────────────────────────────────────────────────────────────────────────

    @Test
    void aTextValueMovesToTheActiveKey_andReadsBackWithoutTheOldOne() {
        UUID id = insertText(before.encrypt("refresh-token-value"));
        ColumnRekeyTarget target = textTarget();

        RekeyTarget.Outcome outcome = target.rekeyBatch(WHOLE_TABLE);

        assertThat(outcome).isEqualTo(new RekeyTarget.Outcome(1, 0));
        EncryptedValue stored = readText(id);
        assertThat(stored.keyId()).isEqualTo("new");
        assertThat(after.decrypt(stored)).isEqualTo("refresh-token-value");
        assertThat(target.countByKeyId()).isEqualTo(Map.of("new", 1L));
    }

    @Test
    void aBinaryValueMovesToTheActiveKey_andReadsBackWithoutTheOldOne() {
        byte[] file = "%PDF-1.6 staged statement".getBytes(StandardCharsets.UTF_8);
        EncryptedBytes old = before.encryptBytes(file);
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO " + SCRATCH + " (id, blob, key_id) VALUES (?, ?, ?)", id, old.data(), old.keyId());
        ColumnRekeyTarget target = new ColumnRekeyTarget(SCRATCH, "blob", "key_id", Kind.BINARY, jdbc, during, duringKeys);

        assertThat(target.rekeyBatch(WHOLE_TABLE)).isEqualTo(new RekeyTarget.Outcome(1, 0));

        Map<String, Object> row = jdbc.queryForMap("SELECT blob, key_id FROM " + SCRATCH + " WHERE id = ?", id);
        assertThat(row.get("key_id")).isEqualTo("new");
        assertThat(after.decryptBytes(new EncryptedBytes("new", (byte[]) row.get("blob")))).isEqualTo(file);
    }

    @Test
    void aValueAlreadyUnderTheActiveKeyIsLeftExactlyAsItWas() {
        EncryptedValue current = during.encrypt("already-new");
        UUID id = insertText(current);

        assertThat(textTarget().rekeyBatch(WHOLE_TABLE)).isEqualTo(RekeyTarget.Outcome.NOTHING);

        assertThat(readText(id)).isEqualTo(current);
    }

    @Test
    void anEmptyColumnIsNeitherCountedNorTouched() {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO " + SCRATCH + " (id, secret, key_id) VALUES (?, NULL, NULL)", id);
        ColumnRekeyTarget target = textTarget();

        assertThat(target.rekeyBatch(WHOLE_TABLE)).isEqualTo(RekeyTarget.Outcome.NOTHING);
        assertThat(target.countByKeyId()).isEmpty();
    }

    @Test
    void aValueThatCannotBeReadIsReportedAndLeftAlone_andDoesNotHoldUpTheRest() {
        // Ordered ids, so the unreadable row is first in every batch that includes it.
        UUID broken = UUID.fromString("00000000-0000-0000-0000-000000000001");
        UUID good = UUID.fromString("00000000-0000-0000-0000-000000000002");
        String garbage = Base64.getEncoder().encodeToString(new byte[64]);
        jdbc.update("INSERT INTO " + SCRATCH + " (id, secret, key_id) VALUES (?, ?, 'old')", broken, garbage);
        EncryptedValue fine = before.encrypt("fine");
        jdbc.update("INSERT INTO " + SCRATCH + " (id, secret, key_id) VALUES (?, ?, ?)", good, fine.ciphertext(), fine.keyId());
        ColumnRekeyTarget target = textTarget();

        // One at a time: the first batch meets only the broken row, the second must move past it.
        assertThat(target.rekeyBatch(1)).isEqualTo(new RekeyTarget.Outcome(0, 1));
        assertThat(target.rekeyBatch(1)).isEqualTo(new RekeyTarget.Outcome(1, 0));

        assertThat(readText(broken)).isEqualTo(new EncryptedValue("old", garbage));
        assertThat(after.decrypt(readText(good))).isEqualTo("fine");
        assertThat(target.countByKeyId()).isEqualTo(Map.of("old", 1L, "new", 1L));
    }

    @Test
    void theServiceReportsWhatIsLeft_andNothingOnceEverythingHasMoved() {
        insertText(before.encrypt("one"));
        insertText(before.encrypt("two"));
        insertText(during.encrypt("three"));
        EncryptionRekeyService service = new EncryptionRekeyService(List.of(textTarget()), duringKeys, new CryptoProperties());
        org.springframework.test.util.ReflectionTestUtils.setField(service, "batchSize", 1);

        assertThat(service.remainingUnderOtherKeys()).isEqualTo(Map.of(SCRATCH + ".secret", Map.of("old", 2L)));
        service.runOnce();
        assertThat(service.remainingUnderOtherKeys()).isEqualTo(Map.of(SCRATCH + ".secret", Map.of("old", 1L)));
        service.runOnce();
        assertThat(service.remainingUnderOtherKeys()).isEmpty();
    }

    // ── stored files ─────────────────────────────────────────────────────────────────────────

    @Test
    void aStoredFileSharedByTwoStatementsIsRewrittenOnce_andBothStillOpen() {
        byte[] file = statementBytes();
        StatementContentService.StoredContent stored = contentService(before).store(file, "application/pdf").orElseThrow();
        StatementImport first = saveStatement(stored);
        StatementImport second = saveStatement(stored);
        String oldObject = stored.address().key();

        objectTarget(60).rekeyBatch(WHOLE_TABLE);

        Map<String, Object> a = objectColumns(first.getId());
        Map<String, Object> b = objectColumns(second.getId());
        assertThat(a.get("encryption_key_id")).isEqualTo("new");
        assertThat(a.get("object_key")).isNotEqualTo(oldObject).isEqualTo(b.get("object_key"));
        assertThat(b.get("encryption_key_id")).isEqualTo("new");
        // Read the way the product reads it, with the old key gone: decrypts, decompresses, and
        // still hashes to the content hash recorded when the customer uploaded it.
        assertThat(contentService(after).read(reload(first))).isEqualTo(file);
        assertThat(contentService(after).read(reload(second))).isEqualTo(file);
    }

    @Test
    void theOldCopyOutlivesTheWait_isCountedUntilItIsGone_andIsThenDeleted() {
        StatementContentService.StoredContent stored = contentService(before).store(statementBytes(), "application/pdf").orElseThrow();
        saveStatement(stored);
        ContentAddress old = stored.address();

        StoredObjectRekeyTarget patient = objectTarget(60);
        patient.rekeyBatch(WHOLE_TABLE);
        patient.rekeyBatch(WHOLE_TABLE);

        assertThat(storage.exists(old)).as("kept while a request already running may still read it").isTrue();
        assertThat(retiredDeletedAt(old.key())).isNull();
        assertThat(patient.countByKeyId()).containsKey(StoredObjectRekeyTarget.RETIRED_AWAITING_DELETE);

        objectTarget(0).rekeyBatch(WHOLE_TABLE);

        assertThat(storage.exists(old)).isFalse();
        assertThat(retiredDeletedAt(old.key())).isNotNull();
    }

    @Test
    void anOldCopyARowNamesAgainIsNotDeleted() {
        StatementContentService.StoredContent stored = contentService(before).store(statementBytes(), "application/pdf").orElseThrow();
        StatementImport statement = saveStatement(stored);
        ContentAddress old = stored.address();
        objectTarget(60).rekeyBatch(WHOLE_TABLE);
        // What a request that loaded the row before the rotation does when it saves afterwards.
        jdbc.update("UPDATE statement_imports SET object_key = ?, encryption_key_id = 'old' WHERE id = ?",
                old.key(), statement.getId());

        // No wait at all, and still it must survive: deleting it would leave the row with no file.
        objectTarget(0).rekeyBatch(WHOLE_TABLE);

        assertThat(storage.exists(old)).isTrue();
        assertThat(retiredDeletedAt(old.key())).isNull();
        // And the row, being under the old key again, was re-keyed again in that same batch.
        assertThat(objectColumns(statement.getId()).get("encryption_key_id")).isEqualTo("new");
        assertThat(objectColumns(statement.getId()).get("object_key")).isNotEqualTo(old.key());
    }

    @Test
    void aFileStoredBeforeEncryptionExistedIsEncryptedUnderTheActiveKey() {
        byte[] file = statementBytes();
        ContentAddress plain = storage.store(file);
        StatementImport statement = new StatementImport();
        statement.setUserId(newUser());
        statement.setAccountId(newAccount(statement.getUserId()));
        statement.setFileName("statement.pdf");
        statement.setSourceFormat("PDF");
        statement.setContentHash(ContentAddress.hashOf(file));
        statement.setObjectKey(plain.key());
        statement = statementImportRepository.saveAndFlush(statement);

        objectTarget(60).rekeyBatch(WHOLE_TABLE);

        assertThat(objectColumns(statement.getId()).get("encryption_key_id")).isEqualTo("new");
        assertThat(contentService(after).read(reload(statement))).isEqualTo(file);
    }

    @Test
    void anUploadStillWaitingAsAJobIsRewritten_andTheWorkerCanStillReadIt() {
        // A job's file is written by the streaming path: encrypted, not compressed.
        byte[] file = statementBytes();
        ContentAddress old = storage.store(before.encryptBytes(file).data());
        ImportJob job = importJobRepository.saveAndFlush(new ImportJob(
                newUser(), "statement.pdf", ContentAddress.hashOf(file), old.key(), "PDF", "old"));

        objectTarget(60).rekeyBatch(WHOLE_TABLE);

        ImportJob reloaded = importJobRepository.findById(job.getId()).orElseThrow();
        assertThat(reloaded.getEncryptionKeyId()).isEqualTo("new");
        assertThat(reloaded.getObjectKey()).isNotEqualTo(old.key());
        assertThat(contentService(after).read(reloaded)).isEqualTo(file);
    }

    @Test
    void aFileWithNoKeyIdThatIsNotThePlainFileItsRowDescribes_isLeftExactlyAsItIs() {
        // The dangerous shape: the row says "not encrypted", the object is in fact ciphertext.
        // Encrypting it again would leave it under two layers with a row that knows about one.
        byte[] file = statementBytes();
        ContentAddress mislabelled = storage.store(before.encryptBytes(file).data());
        StatementImport statement = new StatementImport();
        statement.setUserId(newUser());
        statement.setAccountId(newAccount(statement.getUserId()));
        statement.setFileName("statement.pdf");
        statement.setSourceFormat("PDF");
        statement.setContentHash(ContentAddress.hashOf(file));
        statement.setObjectKey(mislabelled.key());
        statement = statementImportRepository.saveAndFlush(statement);

        assertThat(objectTarget(0).rekeyBatch(WHOLE_TABLE).failed()).isPositive();

        Map<String, Object> row = objectColumns(statement.getId());
        assertThat(row.get("object_key")).isEqualTo(mislabelled.key());
        assertThat(row.get("encryption_key_id")).isNull();
        assertThat(storage.exists(mislabelled)).isTrue();
    }

    @Test
    void aFileMissingFromStorageIsCountedApart_notAsSomethingTheOldKeyIsStillNeededFor() {
        StatementContentService.StoredContent stored = contentService(before).store(statementBytes(), "application/pdf").orElseThrow();
        StatementImport statement = saveStatement(stored);
        storage.delete(stored.address().key());
        StoredObjectRekeyTarget target = objectTarget(60);

        assertThat(target.rekeyBatch(WHOLE_TABLE).failed()).isPositive();

        assertThat(objectColumns(statement.getId()).get("object_key")).isEqualTo(stored.address().key());
        Map<String, Long> counts = target.countByKeyId();
        assertThat(counts).containsKey(StoredObjectRekeyTarget.MISSING_FROM_STORAGE);
        assertThat(counts).doesNotContainKey("old");
    }

    @Test
    void aNewCopyNoRowEndsUpNaming_isDeleted_ratherThanKeptForever() {
        StatementContentService.StoredContent stored = contentService(before).store(statementBytes(), "application/pdf").orElseThrow();
        StatementImport statement = saveStatement(stored);
        objectTarget(60).rekeyBatch(WHOLE_TABLE);
        String newObject = (String) objectColumns(statement.getId()).get("object_key");
        ContentAddress newAddress = new ContentAddress(stored.address().hash(), newObject);
        // What an account purge does in the same moment: the row goes.
        jdbc.update("DELETE FROM statement_imports WHERE id = ?", statement.getId());

        objectTarget(0).rekeyBatch(WHOLE_TABLE);

        assertThat(storage.exists(newAddress)).isFalse();
        assertThat(storage.exists(stored.address())).isFalse();
    }

    @Test
    void aNewCopyInUseIsKept_andNeverCountsAsWaiting() {
        StatementContentService.StoredContent stored = contentService(before).store(statementBytes(), "application/pdf").orElseThrow();
        StatementImport statement = saveStatement(stored);
        objectTarget(60).rekeyBatch(WHOLE_TABLE);
        String newObject = (String) objectColumns(statement.getId()).get("object_key");

        StoredObjectRekeyTarget impatient = objectTarget(0);
        impatient.rekeyBatch(WHOLE_TABLE);
        impatient.rekeyBatch(WHOLE_TABLE);

        assertThat(storage.exists(new ContentAddress(stored.address().hash(), newObject))).isTrue();
        assertThat(impatient.countByKeyId()).doesNotContainKey(StoredObjectRekeyTarget.RETIRED_AWAITING_DELETE);
        assertThat(contentService(after).read(reload(statement))).isNotEmpty();
    }

    @Test
    void retiringAKeyThatStillHoldsDataIsFound() {
        insertText(before.encrypt("still-old"));
        insertText(during.encrypt("moved"));
        EncryptionRekeyService service = new EncryptionRekeyService(List.of(textTarget()), duringKeys, new CryptoProperties());

        assertThat(service.underKeys(List.of("old"))).isEqualTo(Map.of(SCRATCH + ".secret", Map.of("old", 1L)));
        assertThat(service.underKeys(List.of("never-used"))).isEmpty();
    }

    // ── the real schema ──────────────────────────────────────────────────────────────────────

    /** The context has one key, so this moves nothing. What it proves is that every registered
     *  target's table and column names exist: a typo there would otherwise surface for the first
     *  time in the middle of a real rotation. */
    @Test
    void everyRegisteredTargetRunsAgainstTheRealSchema() {
        assertThat(registeredTargets).hasSizeGreaterThanOrEqualTo(7);
        for (RekeyTarget target : registeredTargets) {
            target.countByKeyId();
            target.rekeyBatch(1);
        }
    }

    /** Batches page by id as a UUID. A table keyed any other way would pass every empty-table check
     *  and fail on its first real row. */
    @Test
    void everyColumnTargetsTableIsKeyedByAUuidId() {
        for (ColumnRekeyTarget target : registeredColumnTargets) {
            String type = jdbc.queryForObject("""
                    SELECT data_type FROM information_schema.columns
                     WHERE table_schema = current_schema() AND table_name = ? AND column_name = 'id'
                    """, String.class, target.table());
            assertThat(type).as(target.table() + ".id").isEqualTo("uuid");
        }
    }

    /** A new column that records an encryption key id, with no target naming it, is data the next
     *  rotation would silently leave under the old key. */
    @Test
    void everyColumnThatRecordsAnEncryptionKeyIdHasATarget() {
        Set<String> covered = new HashSet<>();
        for (ColumnRekeyTarget target : registeredColumnTargets) {
            covered.add(target.table() + "." + target.keyIdColumn());
        }
        // Their key id describes a stored file, which StoredObjectRekeyTarget handles by object.
        covered.add("statement_imports.encryption_key_id");
        covered.add("import_jobs.encryption_key_id");

        List<String> inSchema = jdbc.queryForList("""
                SELECT table_name || '.' || column_name FROM information_schema.columns
                 WHERE table_schema = current_schema() AND column_name LIKE '%encryption_key_id'
                """, String.class);

        assertThat(inSchema).isNotEmpty();
        assertThat(covered).containsAll(inSchema);
    }

    // ── helpers ──────────────────────────────────────────────────────────────────────────────

    private static String randomKey() {
        byte[] raw = new byte[32];
        new java.security.SecureRandom().nextBytes(raw);
        return Base64.getEncoder().encodeToString(raw);
    }

    private static KeyProvider provider(String activeKeyId, Map<String, String> keys) {
        CryptoProperties properties = new CryptoProperties();
        properties.setActiveKeyId(activeKeyId);
        properties.setKeys(new LinkedHashMap<>(keys));
        return new EnvironmentKeyProvider(properties);
    }

    private ColumnRekeyTarget textTarget() {
        return new ColumnRekeyTarget(SCRATCH, "secret", "key_id", Kind.TEXT, jdbc, during, duringKeys);
    }

    private StoredObjectRekeyTarget objectTarget(long deleteAfterMinutes) {
        return new StoredObjectRekeyTarget(jdbc, tx, Optional.of(storage), during, duringKeys, deleteAfterMinutes);
    }

    private StatementContentService contentService(EncryptionService encryption) {
        return new StatementContentService(Optional.of(storage), encryption, "filesystem", "");
    }

    private UUID insertText(EncryptedValue value) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO " + SCRATCH + " (id, secret, key_id) VALUES (?, ?, ?)", id, value.ciphertext(), value.keyId());
        return id;
    }

    private EncryptedValue readText(UUID id) {
        Map<String, Object> row = jdbc.queryForMap("SELECT secret, key_id FROM " + SCRATCH + " WHERE id = ?", id);
        return new EncryptedValue((String) row.get("key_id"), (String) row.get("secret"));
    }

    private static byte[] statementBytes() {
        return ("%PDF-1.6\nrekey-" + UUID.randomUUID()).getBytes(StandardCharsets.UTF_8);
    }

    private UUID newUser() {
        User user = new User();
        user.setEmail("rekey-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Rekey Test User");
        UUID id = userRepository.save(user).getId();
        createdUsers.add(id);
        return id;
    }

    private UUID newAccount(UUID userId) {
        Account account = new Account();
        account.setUserId(userId);
        account.setName("Test Savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.valueOf(1000));
        return accountRepository.save(account).getId();
    }

    private StatementImport saveStatement(StatementContentService.StoredContent stored) {
        UUID userId = newUser();
        StatementImport statement = new StatementImport();
        statement.setUserId(userId);
        statement.setAccountId(newAccount(userId));
        statement.setFileName("statement.pdf");
        statement.setSourceFormat("PDF");
        statement.setContentHash(stored.address().hash());
        statement.setObjectKey(stored.address().key());
        statement.setOriginalSize(stored.originalSize());
        statement.setStoredSize(stored.storedSize());
        statement.setCompressionType(stored.compressionType());
        statement.setOriginalMimeType(stored.mimeType());
        statement.setEncryptionKeyId(stored.encryptionKeyId());
        return statementImportRepository.saveAndFlush(statement);
    }

    private Map<String, Object> objectColumns(UUID statementId) {
        return jdbc.queryForMap("SELECT object_key, encryption_key_id FROM statement_imports WHERE id = ?", statementId);
    }

    private StatementImport reload(StatementImport statement) {
        return statementImportRepository.findById(statement.getId()).orElseThrow();
    }

    private java.sql.Timestamp retiredDeletedAt(String objectKey) {
        return jdbc.queryForObject("SELECT deleted_at FROM encryption_rekey_retired_objects WHERE object_key = ?",
                java.sql.Timestamp.class, objectKey);
    }
}
