package com.finora.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import com.finora.accounts.AccountDto;
import com.finora.entity.StatementImport;
import com.finora.repository.StatementImportRepository;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public class StatementImportDto {

    /** duplicateCount: how many of this import's own transactions are currently flagged
     *  ReconciliationStatus.DUPLICATE -- computed on read from existing transaction data
     *  (StatementImportService), not stored on StatementImport itself. Financial Intelligence
     *  Workspace, Statement Imports module: "Processing Time" and "Import Logs" were considered
     *  for this same module and deliberately descoped -- neither a start/end processing timestamp
     *  nor a per-row import log is captured anywhere today, and adding that storage is new
     *  intelligence/schema, not the "visualize what already exists" reuse this phase is scoped to
     *  (see docs/team-message-financial-intelligence-workspace-kickoff.md's non-goals). Duplicate
     *  count had no such gap -- ReconciliationStatus already exists on every transaction. */
    @Schema(name = "StatementImportSummary")
    public record Summary(
            UUID id,
            String fileName,
            LocalDate statementPeriodStart,
            LocalDate statementPeriodEnd,
            BigDecimal openingBalance,
            BigDecimal closingBalance,
            // Credit-card statement entity, roadmap item 6 -- null for a non-credit-card statement,
            // same as on StatementImport itself. See that entity's own doc comment.
            BigDecimal totalAmountDue,
            LocalDate paymentDueDate,
            int transactionsImported,
            int transactionsSkipped,
            Instant importedAt,
            int duplicateCount,
            // StatementImport.storedSize's own doc comment: bytes actually written to the object
            // store (post-compression), recorded at confirm time -- ONLY when a storage provider
            // is configured (app.statement-storage.provider); a legacy row, or any row confirmed
            // with no provider set, has this null rather than 0. Was written since V92 but never
            // read anywhere before this field -- exposing it is what lets a future "storage used"
            // feature (or a one-off SUM query) answer with real numbers instead of a guess.
            Long storedSize,
            // The Fynora name (StatementName): two lines for the app and the two download file
            // names. fileName above stays the name the person uploaded, for the detail page's
            // "Uploaded as" line and for app versions that predate these fields. All four are null
            // only where a caller has no account to name the statement by (data export).
            String displayTitle,
            String displaySubtitle,
            String downloadFileName,
            String summaryFileName,
            // The statement that replaced this one, or null while it counts. See
            // StatementImportService.supersede.
            UUID supersededBy,
            // The first import of this same file into this same account, when this is a later one.
            // Only the statement list works it out (StatementImportService.sameFileAs): null
            // elsewhere, for a replaced statement, and for an old row with no file hash.
            UUID sameFileAs,
            // Only the latest month of a longer file was added (StatementImport.latestMonthOnly). The
            // period above is then that month.
            boolean latestMonthOnly
    ) {
        public static Summary from(StatementImport s, int duplicateCount) {
            return from(s, duplicateCount, null);
        }

        public static Summary from(StatementImport s, int duplicateCount, com.finora.imports.naming.StatementName name) {
            return new Summary(s.getId(), s.getFileName(), s.getStatementPeriodStart(), s.getStatementPeriodEnd(),
                    s.getOpeningBalance(), s.getClosingBalance(), s.getTotalAmountDue(), s.getPaymentDueDate(),
                    s.getTransactionsImported(), s.getTransactionsSkipped(), s.getImportedAt(), duplicateCount,
                    s.getStoredSize(),
                    name == null ? null : name.title(), name == null ? null : name.subtitle(),
                    name == null ? null : name.originalFileName(), name == null ? null : name.summaryFileName(),
                    s.getSupersededBy(), null, s.isLatestMonthOnly());
        }

        /** Same mapping as {@link #from(StatementImport, int)}, from the {@code fileContent}-free
         *  projection instead of the full entity -- see
         *  {@code StatementImportRepository.StatementMetadata}'s own doc comment for why
         *  {@code DataExportService} needs this overload rather than the entity one. */
        public static Summary from(StatementImportRepository.StatementMetadata s, int duplicateCount) {
            return from(s, duplicateCount, null, null);
        }

        public static Summary from(StatementImportRepository.StatementMetadata s, int duplicateCount,
                                   com.finora.imports.naming.StatementName name, UUID sameFileAs) {
            return new Summary(s.getId(), s.getFileName(), s.getStatementPeriodStart(), s.getStatementPeriodEnd(),
                    s.getOpeningBalance(), s.getClosingBalance(), s.getTotalAmountDue(), s.getPaymentDueDate(),
                    s.getTransactionsImported(), s.getTransactionsSkipped(), s.getImportedAt(), duplicateCount,
                    s.getStoredSize(),
                    name == null ? null : name.title(), name == null ? null : name.subtitle(),
                    name == null ? null : name.originalFileName(), name == null ? null : name.summaryFileName(),
                    s.getSupersededBy(), sameFileAs, s.isLatestMonthOnly());
        }
    }

    /** One entry per account that has ever had a statement imported — accounts with no import
     *  history simply don't appear, rather than showing an empty group.
     *
     *  deleted/deletedAt cover the "account was deleted after a statement was imported into it"
     *  case (see StatementImportService.listGroupedByAccount): that history still deserves to
     *  show up, but only for a 7-day grace period after deletion — after that the group is
     *  dropped from the response entirely rather than lingering forever. */
    public record AccountGroup(
            UUID accountId, String accountName, String accountType, AccountDto.BankDto bank,
            List<Summary> statements, boolean deleted, Instant deletedAt,
            // MANUAL or ACCOUNT_AGGREGATOR -- see Account.PrimarySource's own doc comment, and
            // AccountDto.primarySource's, which this mirrors. StatementHistory.tsx uses this to
            // disable/label "Re-import Statement" for an AA-linked account's group, the same way
            // Import.tsx's account picker already does for AccountDto -- without it, "Reimport"
            // routes straight to Import.tsx with the account pre-selected, bypassing the picker's
            // disabled-option signal entirely and only surfacing AccountAggregatorGuard's 409 after
            // the user clicks "Confirm Import".
            String primarySource
    ) {}

    /** Result of "Re-import Statement": replays the originally-stored file back through the same
     *  staging pipeline as a fresh upload, but already scoped to the account it was imported into
     *  (no "create new account" choice needed — the account already exists). */
    public record ReimportResult(ImportDto.StagingResponse staging, UUID accountId, String accountName,
                                 // Set when only one month of the stored file is offered: the statement was
                                 // imported as only its latest month, and the person's plan still has the
                                 // one-month limit. staging then holds only that month. Null otherwise.
                                 OnlyMonth onlyMonth) {}

    /** The one calendar month a re-import offers, first to last day. */
    @Schema(name = "ReimportOnlyMonth")
    public record OnlyMonth(LocalDate from, LocalDate to) {}

    /**
     * Optional body for "Re-import Statement". Exists only to carry the document password for a
     * password-protected PDF: re-import re-parses the ORIGINAL stored bytes, and those bytes are
     * still encrypted -- the password used at upload time is deliberately never persisted (see
     * PdfPreviewGenerator's password parameter), so it has to be supplied again here.
     *
     * The whole body is optional, and so is the field, so an existing client that posts nothing at
     * all still works exactly as before. Deliberately a body rather than a query parameter: a
     * document password in a URL would be captured by access logs, proxy logs and browser history.
     */
    public record ReimportRequest(String password) {}

    /**
     * Result of "Import this one as a replacement?" (Phase 4 of the coverage proposal, §0.3/§0.23):
     * a later re-upload of the exact same statement period, confirmed as its own statement, then
     * explicitly marked as replacing the original.
     *
     * @param supersededStatementId   the original statement, now excluded from Account.balance,
     *                                coverage, and Insights -- but never deleted, see
     *                                {@code StatementImportService.supersede}
     * @param supersededByStatementId the replacement, already confirmed before this call
     * @param balanceReversed         whether the original's continuing contribution to
     *                                Account.balance was reversed (true only for {@code ADDITIVE})
     * @param warning                 non-null only when the original predates balance-application-
     *                                mode tracking ({@code UNKNOWN_LEGACY}) -- no automatic reversal
     *                                was attempted, and an administrator should verify the account's
     *                                balance by hand
     */
    public record SupersedeResult(UUID supersededStatementId, UUID supersededByStatementId,
                                   boolean balanceReversed, String warning) {}

    /** Body for {@code POST /{id}/supersede} -- {@code id} in the path is the ORIGINAL statement
     *  being replaced, {@code supersededByStatementId} the already-confirmed replacement. */
    public record SupersedeRequest(
            @jakarta.validation.constraints.NotNull(message = "supersededByStatementId is required")
            UUID supersededByStatementId) {}
}
