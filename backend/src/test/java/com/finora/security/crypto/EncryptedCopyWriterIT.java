package com.finora.security.crypto;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.HeldStatement;
import com.finora.entity.HeldStatementEvent;
import com.finora.entity.ImportJob;
import com.finora.entity.ImportSession;
import com.finora.entity.StatementImport;
import com.finora.entity.User;
import com.finora.imports.analysis.StatementAnalysisSession;
import com.finora.imports.analysis.StatementAnalysisSessionRepository;
import com.finora.repository.AccountRepository;
import com.finora.repository.HeldStatementEventRepository;
import com.finora.repository.HeldStatementRepository;
import com.finora.repository.ImportJobRepository;
import com.finora.repository.ImportSessionRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.UserRepository;
import com.finora.service.StatementImportService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * FYN-05 phase 3a against a real Postgres: what is in the encrypted columns after ordinary saves.
 * Every check reads the raw row with SQL. All values are synthetic.
 */
class EncryptedCopyWriterIT extends AbstractIntegrationTest {

    private static final String ROWS = "[{\"description\":\"UPI/SYNTHETIC PAYEE/₹ 250 चाय\"}]";

    @Autowired private RowEncryptionProperties properties;
    @Autowired private RowEncryptor rowEncryptor;
    @Autowired private UserKeyService userKeys;
    @Autowired private EncryptedCopyWriter writer;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private javax.sql.DataSource dataSource;
    @Autowired private TransactionTemplate tx;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private ImportSessionRepository sessionRepository;
    @Autowired private ImportJobRepository jobRepository;
    @Autowired private StatementImportRepository statementRepository;
    @Autowired private HeldStatementRepository heldRepository;
    @Autowired private HeldStatementEventRepository eventRepository;
    @Autowired private StatementAnalysisSessionRepository analysisRepository;
    @Autowired private StatementImportService statementImportService;

    private final List<UUID> createdUsers = new ArrayList<>();

    @AfterEach
    void cleanUp() {
        properties.setDualWriteTables(new ArrayList<>());
        for (UUID user : createdUsers) {
            jdbc.update("DELETE FROM import_jobs WHERE user_id = ?", user);
            jdbc.update("DELETE FROM import_sessions WHERE user_id = ?", user);
            jdbc.update("DELETE FROM user_data_keys WHERE user_id = ?", user);
        }
    }

    @Test
    void switchedOff_whichIsTheDefault_writesNoCopyAndCreatesNoKey() {
        UUID user = newUser();
        ImportSession session = sessionRepository.save(session(user));

        Map<String, Object> row = row("import_sessions", session.getId());
        assertThat(row.get("staged_rows_json")).isEqualTo(ROWS);
        assertThat(encryptedValues(row)).containsOnlyNulls();
        assertThat(keyCount(user)).isZero();
    }

    @Test
    void aNewImportSession_hasEveryEvidenceColumnCopied_andEachCopyReadsBackTheSame() {
        switchOn("import_sessions");
        UUID user = newUser();
        ImportSession session = session(user);
        session.setDetectedAccountJson("{\"holder\":\"SYNTHETIC HOLDER\"}");
        session.setSectionsJson("[1]");
        session.setLayoutMetadataJson("{\"headers\":[\"Date\"]}");
        session.setCreditCardSummaryJson("{\"due\":1}");
        session.setVerificationReportJson("");
        UUID id = sessionRepository.save(session).getId();

        Map<String, Object> row = row("import_sessions", id);
        assertThat(row.get("staged_rows_json")).isEqualTo(ROWS);
        assertThat((String) row.get("staged_rows_json_enc")).startsWith("r1:1:").doesNotContain("SYNTHETIC");
        assertEveryCopyMatches("import_sessions", id, user, row);
        assertThat(encryptedValues(row)).hasSize(7).doesNotContainNull();
    }

    @Test
    void aColumnWithNoValue_hasNoCopy() {
        switchOn("import_sessions");
        UUID id = sessionRepository.save(session(newUser())).getId();

        Map<String, Object> row = row("import_sessions", id);
        assertThat(row.get("staged_rows_json_enc")).isNotNull();
        assertThat(row.get("sections_json")).isNull();
        assertThat(row.get("sections_json_enc")).isNull();
    }

    @Test
    void onlyTheTablesNamedAreCopied() {
        switchOn("import_sessions");
        UUID user = newUser();
        assertThat(row("statement_imports", statement(user).getId()).get("layout_metadata_json_enc")).isNull();

        switchOn(" statement_imports ", "");
        StatementImport statement = statement(user);
        assertEveryCopyMatches("statement_imports", statement.getId(), user, row("statement_imports", statement.getId()));
        assertThat(row("statement_imports", statement.getId()).get("layout_metadata_json_enc")).isNotNull();
        UUID session = sessionRepository.save(session(user)).getId();
        assertThat(encryptedValues(row("import_sessions", session))).containsOnlyNulls();
    }

    /** The copy is set while the row is being written; the entity must agree, or the next flush sees
     *  a change that is not one and writes the row (and bumps its version) a second time. */
    @Test
    void writingTheCopyIsNotMistakenForASecondChange() {
        switchOn("statement_imports");
        UUID user = newUser();
        UUID id = tx.execute(status -> {
            StatementImport saved = statement(user);
            statementRepository.flush();
            statementRepository.flush();
            return saved.getId();
        });
        assertThat(row("statement_imports", id).get("version")).isEqualTo(0L);

        tx.executeWithoutResult(status -> {
            statementRepository.findById(id).orElseThrow().setLayoutMetadataJson("{\"headers\":[\"Changed\"]}");
            statementRepository.flush();
            statementRepository.flush();
        });
        assertThat(row("statement_imports", id).get("version")).isEqualTo(1L);
        assertEveryCopyMatches("statement_imports", id, user, row("statement_imports", id));
    }

    @Test
    void aHeldStatementsNotesAreCopiedAsTheyChange_andOnlyTheChangedOneIsRewritten() {
        switchOn("held_statements");
        UUID user = newUser();
        ImportJob job = jobRepository.save(new ImportJob(user, "s.pdf", "hash-" + UUID.randomUUID(), "objects/copy-it",
                "PDF", null));
        HeldStatement held = new HeldStatement("HS-COPY-" + UUID.randomUUID().toString().substring(0, 8), job.getId(),
                user, "objects/copy-it", "Closing balance does not match");
        UUID id = heldRepository.save(held).getId();
        String firstSummaryCopy = (String) row("held_statements", id).get("trigger_summary_enc");
        assertThat(firstSummaryCopy).isNotNull();

        tx.executeWithoutResult(status -> {
            HeldStatement loaded = heldRepository.findById(id).orElseThrow();
            loaded.addNotes("Synthetic engineer note");
            loaded.recordEngineerFindings("Synthetic cause", "ref");
            loaded.recordAiSuggestion("Synthetic suggestion", Instant.now());
        });

        Map<String, Object> row = row("held_statements", id);
        assertThat(row.get("trigger_summary_enc")).isEqualTo(firstSummaryCopy);
        assertThat(encryptedValues(row)).hasSize(4).doesNotContainNull();
        assertEveryCopyMatches("held_statements", id, user, row);
    }

    /** Switching off must not leave a copy of an older value behind for a later phase to trust. */
    @Test
    void switchedOffAgain_aChangedValueClearsItsCopy_andAnUnchangedOneKeepsIt() {
        switchOn("import_sessions");
        UUID user = newUser();
        ImportSession session = session(user);
        session.setDetectedAccountJson("{\"a\":1}");
        UUID id = sessionRepository.save(session).getId();
        Object accountCopy = row("import_sessions", id).get("detected_account_json_enc");

        properties.setDualWriteTables(new ArrayList<>());
        tx.executeWithoutResult(status -> sessionRepository.findById(id).orElseThrow().setStagedRowsJson("[]"));

        Map<String, Object> row = row("import_sessions", id);
        assertThat(row.get("staged_rows_json")).isEqualTo("[]");
        assertThat(row.get("staged_rows_json_enc")).isNull();
        assertThat(row.get("detected_account_json_enc")).isEqualTo(accountCopy).isNotNull();
    }

    @Test
    void savingAnOldRowForAnotherReason_neitherFillsACopyNorCreatesAKey() {
        UUID user = newUser();
        UUID id = sessionRepository.save(session(user)).getId();
        switchOn("import_sessions");

        tx.executeWithoutResult(status -> sessionRepository.findById(id).orElseThrow().setSourceDomain("example.com"));

        Map<String, Object> row = row("import_sessions", id);
        assertThat(row.get("source_domain")).isEqualTo("example.com");
        assertThat(encryptedValues(row)).containsOnlyNulls();
        assertThat(keyCount(user)).isZero();
    }

    /** The key cannot be created while the customer's own row is uncommitted. The import still saves. */
    @Test
    @Timeout(30)
    void whenTheCopyCannotBeEncrypted_theRowIsStillSaved() {
        switchOn("import_sessions");
        UUID id = tx.execute(status -> {
            UUID user = newUser();
            userRepository.flush();
            return sessionRepository.saveAndFlush(session(user)).getId();
        });
        Map<String, Object> row = row("import_sessions", id);
        assertThat(row.get("staged_rows_json")).isEqualTo(ROWS);
        assertThat(row.get("staged_rows_json_enc")).isNull();
    }

    /** The caller holds the customer's row, the key insert wants it: without a limit neither ends. */
    @Test
    @Timeout(30)
    void whenTheCallerHoldsTheCustomersRow_theSaveGivesUpOnTheCopy_ratherThanHanging() {
        switchOn("import_sessions");
        UUID user = newUser();
        UUID id = tx.execute(status -> {
            jdbc.queryForList("SELECT id FROM users WHERE id = ? FOR UPDATE", user);
            ImportSession session = session(user);
            session.setDetectedAccountJson("{}");
            session.setLayoutMetadataJson("{}");
            long started = System.nanoTime();
            UUID saved = sessionRepository.saveAndFlush(session).getId();
            // One wait of two seconds for the row, not one per column.
            assertThat(java.time.Duration.ofNanos(System.nanoTime() - started)).isLessThan(java.time.Duration.ofSeconds(4));
            return saved;
        });
        assertThat(row("import_sessions", id).get("staged_rows_json")).isEqualTo(ROWS);
        assertThat(row("import_sessions", id).get("staged_rows_json_enc")).isNull();
    }

    @Test
    void deletingAStatement_removesTheEncryptedCopyToo() {
        switchOn("statement_imports");
        UUID user = newUser();
        UUID id = statement(user).getId();
        assertThat(encryptedValues(row("statement_imports", id))).hasSize(2).doesNotContainNull();

        statementImportService.delete(user, id, user);

        assertThat(row("statement_imports", id).get("deleted_at")).isNotNull();
        assertThat(row("statement_imports", id).get("layout_metadata_json")).isNull();
        assertThat(row("statement_imports", id).get("file_name")).isEqualTo(StatementImport.DELETED_FILE_NAME);
        assertThat(encryptedValues(row("statement_imports", id))).hasSize(2).containsOnlyNulls();
    }

    @Test
    void anUploadsFileNameAndItsErrorAreCopied_andTheErrorsCopyFollowsIt() {
        switchOn("import_jobs");
        UUID user = newUser();
        UUID id = jobRepository.save(new ImportJob(user, "Synthetic Name May.pdf", "hash-" + UUID.randomUUID(),
                "objects/copy-it", "PDF", null)).getId();
        assertThat(row("import_jobs", id).get("file_name_enc")).isNotNull();
        assertThat(row("import_jobs", id).get("last_error_enc")).isNull();

        for (String error : List.of("IllegalStateException: SYNTHETIC ROW", "IllegalStateException: ANOTHER ROW")) {
            tx.executeWithoutResult(status -> jobRepository.findById(id).orElseThrow().recordFailure(error, Instant.now()));
            assertThat(row("import_jobs", id).get("last_error")).isEqualTo(error);
            assertThat(row("import_jobs", id).get("last_error_enc")).isNotNull();
            assertEveryCopyMatches("import_jobs", id, user, row("import_jobs", id));
        }
    }

    /** An event has no customer of its own in the code that writes it; it takes the held statement's. */
    @Test
    void aHeldStatementsHistoryNote_isEncryptedUnderTheCustomersKey_notTheStaffMembers() {
        switchOn("held_statement_events");
        UUID customer = newUser();
        UUID staff = newUser();
        ImportJob job = jobRepository.save(new ImportJob(customer, "s.pdf", "hash-" + UUID.randomUUID(),
                "objects/copy-it", "PDF", null));
        HeldStatement held = heldRepository.save(new HeldStatement(
                "HS-COPY-" + UUID.randomUUID().toString().substring(0, 8), job.getId(), customer, "objects/copy-it", "x"));
        UUID id = eventRepository.save(new HeldStatementEvent(held, staff, "NOTES_UPDATED", null, null,
                "Synthetic note quoting a row")).getId();

        Map<String, Object> row = row("held_statement_events", id);
        assertThat(row.get("user_id")).isEqualTo(customer);
        assertThat(row.get("notes_enc")).isNotNull();
        assertEveryCopyMatches("held_statement_events", id, customer, row);
        assertThat(keyCount(staff)).isZero();
    }

    /** Rows from before V373 get their customer from the migration's own statement, run here as it is. */
    @Test
    void theMigrationFillsInTheCustomerOfAnExistingHistoryRow() throws IOException {
        UUID customer = newUser();
        ImportJob job = jobRepository.save(new ImportJob(customer, "s.pdf", "hash-" + UUID.randomUUID(),
                "objects/copy-it", "PDF", null));
        HeldStatement held = heldRepository.save(new HeldStatement(
                "HS-COPY-" + UUID.randomUUID().toString().substring(0, 8), job.getId(), customer, "objects/copy-it", "x"));
        UUID id = jdbc.queryForObject("INSERT INTO held_statement_events (held_statement_id, event_type) VALUES (?, 'OLD')"
                + " RETURNING id", UUID.class, held.getId());
        assertThat(row("held_statement_events", id).get("user_id")).isNull();

        String migration = Files.readString(Path.of(
                "src/main/resources/db/migration/V373__import_text_encrypted_copies.sql"));
        jdbc.execute(migration.substring(migration.indexOf("UPDATE held_statement_events")));

        assertThat(row("held_statement_events", id).get("user_id")).isEqualTo(customer);
    }

    @Test
    void whatWasKeptAboutARead_isCopied_andDeletingTheAccountClearsTheCopiesToo() {
        switchOn("statement_analysis_sessions");
        UUID user = newUser();
        UUID id = analysisRepository.save(analysis(user)).getId();
        try {
            Map<String, Object> row = row("statement_analysis_sessions", id);
            assertThat(row.get("file_name_enc")).isNotNull();
            assertThat(row.get("failure_detail_enc")).isNotNull();
            assertEveryCopyMatches("statement_analysis_sessions", id, user, row);

            tx.executeWithoutResult(status -> analysisRepository.anonymizeByUserId(user));

            Map<String, Object> after = row("statement_analysis_sessions", id);
            assertThat(after.get("file_name")).isNull();
            assertThat(encryptedValues(after)).hasSize(3).containsOnlyNulls();
        } finally {
            jdbc.update("DELETE FROM statement_analysis_sessions WHERE id = ?", id);
        }
    }

    /** No customer means no key. The row is saved, without a copy, and that is not an error. */
    @Test
    void aRowThatBelongsToNoCustomer_isSavedWithoutACopy() {
        switchOn("statement_analysis_sessions");
        UUID id = analysisRepository.save(analysis(null)).getId();
        try {
            Map<String, Object> row = row("statement_analysis_sessions", id);
            assertThat(row.get("file_name")).isEqualTo("Synthetic Name May.pdf");
            assertThat(encryptedValues(row)).containsOnlyNulls();
        } finally {
            jdbc.update("DELETE FROM statement_analysis_sessions WHERE id = ?", id);
        }
    }

    @Test
    void deletingACustomersKeys_makesTheirCopiesUnreadable_onThisServerToo() {
        switchOn("import_sessions");
        UUID user = newUser();
        UUID id = sessionRepository.save(session(user)).getId();
        String copy = (String) row("import_sessions", id).get("staged_rows_json_enc");

        tx.executeWithoutResult(status -> userKeys.deleteKeysOf(user));

        assertThat(keyCount(user)).isZero();
        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                rowEncryptor.decrypt(user, "import_sessions.staged_rows_json:" + id, copy))
                .isInstanceOf(EncryptionException.class);
    }

    /** save() of an object that is not the loaded one copies every field over, its empty copies too. */
    @Test
    void savingAnObjectThatNeverHadTheCopies_doesNotEraseThem() {
        switchOn("held_statements");
        UUID user = newUser();
        ImportJob job = jobRepository.save(new ImportJob(user, "s.pdf", "hash-" + UUID.randomUUID(), "objects/copy-it",
                "PDF", null));
        // The id is set by the constructor, so save() returns another object and this one stays without copies.
        HeldStatement original = new HeldStatement("HS-COPY-" + UUID.randomUUID().toString().substring(0, 8),
                job.getId(), user, "objects/copy-it", "Closing balance does not match");
        heldRepository.save(original);
        Object copy = row("held_statements", original.getId()).get("trigger_summary_enc");
        assertThat(copy).isNotNull();

        original.addNotes("Synthetic engineer note");
        heldRepository.save(original);

        Map<String, Object> row = row("held_statements", original.getId());
        assertThat(row.get("engineer_notes_enc")).isNotNull();
        assertThat(row.get("trigger_summary_enc")).isEqualTo(copy);
    }

    /** As many customers as there are connections import for the first time at once, each already
     *  holding one. If each then waited for a second, for the key, none could get it. */
    @Test
    @Timeout(60)
    void manyFirstImportsAtOnce_doNotBlockEachOtherOutOfTheConnectionPool() throws Exception {
        switchOn("import_sessions");
        int customers = dataSource.unwrap(com.zaxxer.hikari.HikariDataSource.class).getMaximumPoolSize();
        List<UUID> users = new ArrayList<>();
        for (int i = 0; i < customers; i++) users.add(newUser());
        java.util.concurrent.CyclicBarrier allConnected = new java.util.concurrent.CyclicBarrier(customers);
        long started;
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(customers)) {
            started = System.nanoTime();
            List<java.util.concurrent.Future<UUID>> saves = users.stream().map(user -> pool.submit(() ->
                    tx.execute(status -> {
                        jdbc.queryForObject("SELECT 1", Integer.class); // takes this transaction's connection
                        try {
                            allConnected.await();
                        } catch (Exception e) {
                            throw new IllegalStateException(e);
                        }
                        return sessionRepository.saveAndFlush(session(user)).getId();
                    }))).toList();
            for (var save : saves) assertThat(row("import_sessions", save.get()).get("staged_rows_json")).isEqualTo(ROWS);
        }
        assertThat(java.time.Duration.ofNanos(System.nanoTime() - started)).isLessThan(java.time.Duration.ofSeconds(6));
    }

    @Test
    void everyEncryptedColumnInTheDatabaseIsWrittenByTheWriter() {
        TreeSet<String> written = new TreeSet<>();
        writer.plans().values().forEach(plan -> plan.copies().forEach(copy -> written.add(copy.place() + "_enc")));
        List<String> inSchema = jdbc.queryForList("""
                SELECT table_name || '.' || column_name FROM information_schema.columns
                 WHERE table_schema = current_schema() AND column_name LIKE '%\\_enc'
                """, String.class);
        assertThat(written).hasSize(19).containsExactlyInAnyOrderElementsOf(inSchema);
    }

    /** SQL that sets a copied column bypasses the writer, so the same file must deal with the copy. */
    @Test
    void sqlThatChangesACopiedColumnAlsoChangesItsCopy() throws IOException {
        List<String> sources = new ArrayList<>();
        try (Stream<Path> files = Files.walk(Path.of("src/main/java"))) {
            for (Path file : files.filter(f -> f.toString().endsWith(".java")).toList()) sources.add(Files.readString(file));
        }
        int found = 0;
        for (EncryptedCopyWriter.Plan plan : writer.plans().values()) {
            for (EncryptedCopyWriter.Copy copy : plan.copies()) {
                String column = copy.place().substring(copy.place().indexOf('.') + 1);
                // "= " but not the annotation's name = "column".
                Pattern sets = Pattern.compile("\\b" + column + "\\s*=\\s*(NULL|\\?|:|')", Pattern.CASE_INSENSITIVE);
                for (String source : sources) {
                    if (!source.contains(plan.table()) || !sets.matcher(source).find()) continue;
                    found++;
                    assertThat(source).as("SQL setting " + copy.place()).containsPattern(column + "_enc\\s*=");
                }
            }
        }
        assertThat(found).as("the scan finds the one such statement there is").isPositive();
    }

    // ── helpers ──────────────────────────────────────────────────────────────────────────────

    private void switchOn(String... tables) {
        properties.setDualWriteTables(new ArrayList<>(List.of(tables)));
    }

    private void assertEveryCopyMatches(String table, UUID id, UUID user, Map<String, Object> row) {
        row.forEach((column, value) -> {
            if (!column.endsWith("_enc") || value == null) return;
            String clear = column.substring(0, column.length() - "_enc".length());
            assertThat(rowEncryptor.decrypt(user, table + "." + clear + ":" + id, (String) value))
                    .as(column).isEqualTo(row.get(clear));
        });
    }

    private static List<Object> encryptedValues(Map<String, Object> row) {
        List<Object> values = new ArrayList<>();
        row.forEach((column, value) -> {
            if (column.endsWith("_enc")) values.add(value);
        });
        return values;
    }

    private Map<String, Object> row(String table, UUID id) {
        return jdbc.queryForMap("SELECT * FROM " + table + " WHERE id = ?", id);
    }

    private long keyCount(UUID user) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM user_data_keys WHERE user_id = ?", Long.class, user);
    }

    private static StatementAnalysisSession analysis(UUID user) {
        return StatementAnalysisSession.failed("SA-" + UUID.randomUUID().toString().substring(0, 20), user,
                StatementAnalysisSession.Source.CUSTOMER_IMPORT, "Synthetic Name May.pdf", "PDF", 10L, null,
                "IMPORT_001", "could not read SYNTHETIC CELL", 5L, null, null);
    }

    private ImportSession session(UUID user) {
        ImportSession session = new ImportSession();
        session.setUserId(user);
        session.setFileName("synthetic.pdf");
        session.setFileContent(new byte[] {1});
        session.setStagedRowsJson(ROWS);
        session.setExpiresAt(Instant.now().plusSeconds(3600));
        return session;
    }

    private StatementImport statement(UUID user) {
        Account account = new Account();
        account.setUserId(user);
        account.setName("Savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.ZERO);
        StatementImport s = new StatementImport();
        s.setUserId(user);
        s.setAccountId(accountRepository.save(account).getId());
        s.setFileName("synthetic.pdf");
        s.setSourceFormat("PDF");
        s.setFileContent(new byte[] {1});
        s.setContentHash("copy-it-" + UUID.randomUUID());
        s.setLayoutMetadataJson("{\"headers\":[\"Date\",\"SYNTHETIC HEADER\"]}");
        return statementRepository.save(s);
    }

    private UUID newUser() {
        User user = new User();
        user.setEmail("copy-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Copy IT User");
        UUID id = userRepository.save(user).getId();
        createdUsers.add(id);
        return id;
    }
}
