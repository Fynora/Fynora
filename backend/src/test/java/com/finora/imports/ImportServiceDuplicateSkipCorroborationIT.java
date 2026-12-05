package com.finora.imports;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.ImportDto.ConfirmRequest;
import com.finora.dto.ImportDto.ConfirmResponse;
import com.finora.dto.ImportDto.ConfirmedRow;
import com.finora.dto.ImportDto.StagedRow;
import com.finora.entity.Account;
import com.finora.entity.ImportSession;
import com.finora.entity.StatementImport;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.MerchantLearningEventRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.UserRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * A statement that overlaps one already imported, confirmed with the overlapping rows unticked
 * because they are already in the ledger.
 *
 * <p>The closing balance check used to count every unticked row as a gap in the arithmetic, so a
 * statement whose closing balance the ledger does reach was reported as not corroborated, and the
 * rows already in Fynora were described as "left unchecked ... not imported" as if data had been
 * lost. An unticked row that matches a transaction already on the target account is part of the
 * ledger the closing balance describes; only rows that are genuinely missing are a gap.
 *
 * <p>All figures are synthetic.
 */
class ImportServiceDuplicateSkipCorroborationIT extends AbstractIntegrationTest {

    @Autowired private ImportService importService;
    @Autowired private ImportSessionService importSessionService;
    @Autowired private AccountRepository accountRepository;
    @Autowired private StatementImportRepository statementImportRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private MerchantLearningEventRepository learningEventRepository;

    private static final byte[] FILE =
            "Date,Description,Amount,Type\n2026-12-01,PLACEHOLDER,1.00,DEBIT\n".getBytes(StandardCharsets.UTF_8);

    private final List<UUID> createdUserIds = new ArrayList<>();

    @AfterEach
    void removeQueuedLearningEvents() {
        if (createdUserIds.isEmpty()) return;
        learningEventRepository.deleteAll(learningEventRepository.findAll().stream()
                .filter(e -> createdUserIds.contains(e.getUserId()))
                .toList());
        createdUserIds.clear();
    }

    private User user() {
        User user = new User();
        user.setEmail("dup-skip-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Duplicate Skip User");
        user.setPhoneVerified(true);
        User saved = userRepository.save(user);
        createdUserIds.add(saved.getId());
        return saved;
    }

    private Account account(User owner, String name) {
        Account account = new Account();
        account.setUserId(owner.getId());
        account.setName(name);
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(new BigDecimal("10000.00"));
        return accountRepository.save(account);
    }

    private static LocalDate dec(int day) {
        return LocalDate.of(2026, 12, day);
    }

    private static LocalDate nov(int day) {
        return LocalDate.of(2026, 11, day);
    }

    /** One statement line, plus whether the review screen flagged it and whether it stays ticked. */
    private record Line(LocalDate date, String description, String amount, String type,
                        boolean flagged, boolean include) {
        StagedRow staged() {
            return new StagedRow(date, description, new BigDecimal(amount), type, "Other", "rule", null,
                    flagged, null, null);
        }

        ConfirmedRow confirmed() {
            return new ConfirmedRow(date, description, new BigDecimal(amount), type, "Other", include,
                    "rule", null, flagged, null, null, false);
        }
    }

    private static Line in(LocalDate date, String description, String amount, String type) {
        return new Line(date, description, amount, type, false, true);
    }

    private static Line flaggedAndUnticked(LocalDate date, String description, String amount, String type) {
        return new Line(date, description, amount, type, true, false);
    }

    private static Line unticked(LocalDate date, String description, String amount, String type) {
        return new Line(date, description, amount, type, false, false);
    }

    private ConfirmResponse confirm(User user, Account account, List<Line> lines, String opening, String closing,
                                    LocalDate periodStart, LocalDate periodEnd) throws Exception {
        ImportSession session = importSessionService.createSession(
                user.getId(), "statement.csv", FILE, lines.stream().map(Line::staged).toList(), null);
        return importService.confirmSession(user.getId(), new ConfirmRequest(
                session.getId(), lines.stream().map(Line::confirmed).toList(), account.getId(), null,
                new BigDecimal(opening), new BigDecimal(closing), null, periodStart, periodEnd, null, null));
    }

    private StatementImport statement(ConfirmResponse response) {
        return statementImportRepository.findById(response.statementImportId()).orElseThrow();
    }

    private BigDecimal balanceOf(Account account) {
        return accountRepository.findById(account.getId()).orElseThrow().getBalance();
    }

    private static void print(String label, ConfirmResponse response, StatementImport saved, BigDecimal balance) {
        System.out.println("[dup-skip probe] " + label
                + " imported=" + response.imported()
                + " skipped=" + response.skipped()
                + " mode=" + saved.getBalanceApplicationMode()
                + " storedOpening=" + saved.getOpeningBalance()
                + " accountBalance=" + balance
                + " warnings=" + response.warnings());
    }

    // First statement: 1-3 Dec, every row imported. 10000 + 5000 - 400 - 2000 = 12600.
    private static final List<Line> FIRST_STATEMENT = List.of(
            in(dec(1), "SALARY CREDIT", "5000.00", "INCOME"),
            in(dec(2), "GROCERY STORE", "400.00", "EXPENSE"),
            in(dec(3), "RENT PAYMENT", "2000.00", "EXPENSE"));

    @Test
    @DisplayName("rows unticked because they are already on the account corroborate the closing balance")
    void duplicatesOnlySkipped_corroborates() throws Exception {
        User user = user();
        Account account = account(user, "Savings");
        confirm(user, account, FIRST_STATEMENT, "10000.00", "12600.00", dec(1), dec(3));

        // Second statement: 1-4 Dec, re-lists 1-3 Dec. 10000 + 5000 - 400 - 2000 - 150 = 12450.
        ConfirmResponse response = confirm(user, account, List.of(
                flaggedAndUnticked(dec(1), "SALARY CREDIT", "5000.00", "INCOME"),
                flaggedAndUnticked(dec(2), "GROCERY STORE", "400.00", "EXPENSE"),
                flaggedAndUnticked(dec(3), "RENT PAYMENT", "2000.00", "EXPENSE"),
                in(dec(4), "COFFEE SHOP", "150.00", "EXPENSE")), "10000.00", "12450.00", dec(1), dec(4));
        StatementImport saved = statement(response);
        print("duplicates-only", response, saved, balanceOf(account));

        assertThat(response.imported()).isEqualTo(1);
        assertThat(response.skipped()).isEqualTo(3);
        assertThat(saved.getBalanceApplicationMode()).isEqualTo(StatementImport.BalanceApplicationMode.ABSOLUTE);
        assertThat(balanceOf(account)).isEqualByComparingTo("12450.00");
        assertThat(response.warnings())
                .contains("3 row(s) were already in Fynora, so they were not imported again.")
                .noneMatch(w -> w.contains("left unchecked"))
                .noneMatch(w -> w.contains("rather than from the statement's stated closing balance"));
    }

    @Test
    @DisplayName("a row genuinely left out still makes the closing balance uncorroborated, even beside duplicates")
    void duplicatesAndGenuinelyExcluded_staysUncorroborated() throws Exception {
        User user = user();
        Account account = account(user, "Savings");
        confirm(user, account, FIRST_STATEMENT, "10000.00", "12600.00", dec(1), dec(3));

        // 10000 + 5000 - 400 - 2000 - 150 - 500 = 11950; the 500 withdrawal is unticked and is not
        // in the ledger.
        ConfirmResponse response = confirm(user, account, List.of(
                flaggedAndUnticked(dec(1), "SALARY CREDIT", "5000.00", "INCOME"),
                flaggedAndUnticked(dec(2), "GROCERY STORE", "400.00", "EXPENSE"),
                flaggedAndUnticked(dec(3), "RENT PAYMENT", "2000.00", "EXPENSE"),
                in(dec(4), "COFFEE SHOP", "150.00", "EXPENSE"),
                unticked(dec(4), "CASH WITHDRAWAL", "500.00", "EXPENSE")), "10000.00", "11950.00", dec(1), dec(4));
        StatementImport saved = statement(response);
        print("mixed", response, saved, balanceOf(account));

        assertThat(response.skipped()).isEqualTo(4);
        assertThat(saved.getBalanceApplicationMode()).isEqualTo(StatementImport.BalanceApplicationMode.ADDITIVE);
        // Moved by the one imported row only: 12600 - 150.
        assertThat(balanceOf(account)).isEqualByComparingTo("12450.00");
        assertThat(response.warnings())
                .contains("1 row(s) were left unchecked during review and were not imported.")
                .contains("3 row(s) were already in Fynora, so they were not imported again.")
                .anyMatch(w -> w.contains("rather than from the statement's stated closing balance")
                        && w.contains("1 row(s) were excluded during review"));
    }

    @Test
    @DisplayName("two identical unticked rows against one ledger row: only one is already in Fynora")
    void eachLedgerRowAccountsForOneUntickedRowOnly() throws Exception {
        User user = user();
        Account account = account(user, "Savings");
        // 10000 - 20 = 9980.
        confirm(user, account, List.of(in(dec(2), "TEA STALL", "20.00", "EXPENSE")),
                "10000.00", "9980.00", dec(1), dec(2));

        // The statement really has two 20.00 tea payments on 2 Dec; the ledger holds one.
        // 10000 - 20 - 20 - 150 = 9810.
        ConfirmResponse response = confirm(user, account, List.of(
                flaggedAndUnticked(dec(2), "TEA STALL", "20.00", "EXPENSE"),
                flaggedAndUnticked(dec(2), "TEA STALL", "20.00", "EXPENSE"),
                in(dec(4), "COFFEE SHOP", "150.00", "EXPENSE")), "10000.00", "9810.00", dec(1), dec(4));
        StatementImport saved = statement(response);
        print("multiplicity", response, saved, balanceOf(account));

        assertThat(saved.getBalanceApplicationMode()).isEqualTo(StatementImport.BalanceApplicationMode.ADDITIVE);
        assertThat(response.warnings())
                .contains("1 row(s) were left unchecked during review and were not imported.")
                .contains("1 row(s) were already in Fynora, so they were not imported again.");
    }

    @Test
    @DisplayName("a row matching a transaction on a different account is not already on this account")
    void matchOnAnotherAccountIsNotPresent() throws Exception {
        User user = user();
        Account other = account(user, "Other savings");
        Account account = account(user, "Savings");
        // The 1-3 Dec rows were imported into the OTHER account.
        confirm(user, other, FIRST_STATEMENT, "10000.00", "12600.00", dec(1), dec(3));

        ConfirmResponse response = confirm(user, account, List.of(
                flaggedAndUnticked(dec(1), "SALARY CREDIT", "5000.00", "INCOME"),
                flaggedAndUnticked(dec(2), "GROCERY STORE", "400.00", "EXPENSE"),
                flaggedAndUnticked(dec(3), "RENT PAYMENT", "2000.00", "EXPENSE"),
                in(dec(4), "COFFEE SHOP", "150.00", "EXPENSE")), "10000.00", "12450.00", dec(1), dec(4));
        StatementImport saved = statement(response);
        print("other-account", response, saved, balanceOf(account));

        assertThat(saved.getBalanceApplicationMode()).isEqualTo(StatementImport.BalanceApplicationMode.ADDITIVE);
        assertThat(balanceOf(account)).isEqualByComparingTo("9850.00");
        assertThat(response.warnings())
                .contains("3 row(s) were left unchecked during review and were not imported.")
                .noneMatch(w -> w.contains("already in Fynora"));
    }

    @Test
    @DisplayName("rows held by a statement for the exact same period do not count: superseding it would remove them")
    void samePeriodStatementRowsAreNotCounted() throws Exception {
        User user = user();
        Account account = account(user, "Savings");
        confirm(user, account, FIRST_STATEMENT, "10000.00", "12600.00", dec(1), dec(3));

        // A second copy of the same 1-3 Dec period with one more row. The user may next mark it as
        // replacing the first, which marks the first's rows superseded, so they cannot vouch for it.
        // 10000 + 5000 - 400 - 2000 - 150 = 12450.
        ConfirmResponse response = confirm(user, account, List.of(
                flaggedAndUnticked(dec(1), "SALARY CREDIT", "5000.00", "INCOME"),
                flaggedAndUnticked(dec(2), "GROCERY STORE", "400.00", "EXPENSE"),
                flaggedAndUnticked(dec(3), "RENT PAYMENT", "2000.00", "EXPENSE"),
                in(dec(3), "COFFEE SHOP", "150.00", "EXPENSE")), "10000.00", "12450.00", dec(1), dec(3));
        StatementImport saved = statement(response);
        print("same-period", response, saved, balanceOf(account));

        // Not ABSOLUTE: the stated closing balance was not applied. (COVERED, measured: the first
        // statement's closing balance already set the account through 3 Dec.)
        assertThat(saved.getBalanceApplicationMode()).isNotEqualTo(StatementImport.BalanceApplicationMode.ABSOLUTE);
        assertThat(response.warnings())
                .anyMatch(w -> w.contains("rather than from the statement's stated closing balance"));
        assertThat(response.warnings())
                .contains("3 row(s) were already in Fynora, so they were not imported again.")
                .noneMatch(w -> w.contains("left unchecked"))
                .anyMatch(w -> w.contains("held only by your other statement for this same period"));
    }

    @Test
    @DisplayName("re-uploading the same statement with every row unticked says the rows are already in Fynora")
    void sameStatementReuploaded_allUnticked_saysAlreadyInFynora() throws Exception {
        User user = user();
        Account account = account(user, "Savings");
        confirm(user, account, FIRST_STATEMENT, "10000.00", "12600.00", dec(1), dec(3));

        ConfirmResponse response = confirm(user, account, List.of(
                flaggedAndUnticked(dec(1), "SALARY CREDIT", "5000.00", "INCOME"),
                flaggedAndUnticked(dec(2), "GROCERY STORE", "400.00", "EXPENSE"),
                flaggedAndUnticked(dec(3), "RENT PAYMENT", "2000.00", "EXPENSE")), "10000.00", "12600.00", dec(1), dec(3));
        print("reupload", response, statement(response), balanceOf(account));

        assertThat(response.imported()).isZero();
        assertThat(balanceOf(account)).isEqualByComparingTo("12600.00");
        assertThat(response.warnings())
                .contains("3 row(s) were already in Fynora, so they were not imported again.")
                .noneMatch(w -> w.contains("left unchecked"));
    }

    @Test
    @DisplayName("a row kept from this same statement is not the ledger copy of an identical row left out")
    void identicalRowKeptInSameStatement_doesNotHoldTheUntickedOne() throws Exception {
        User user = user();
        Account account = account(user, "Savings");

        // Two real 20.00 tea payments on 2 Dec, nothing in the ledger yet; the user keeps one.
        // 10000 - 20 - 20 = 9960: the unticked one is a genuine gap.
        ConfirmResponse response = confirm(user, account, List.of(
                in(dec(2), "TEA STALL", "20.00", "EXPENSE"),
                unticked(dec(2), "TEA STALL", "20.00", "EXPENSE")), "10000.00", "9960.00", dec(1), dec(2));
        StatementImport saved = statement(response);
        print("same-statement", response, saved, balanceOf(account));

        assertThat(saved.getBalanceApplicationMode()).isNotEqualTo(StatementImport.BalanceApplicationMode.ABSOLUTE);
        assertThat(balanceOf(account)).isEqualByComparingTo("9980.00");
        assertThat(response.warnings())
                .contains("1 row(s) were left unchecked during review and were not imported.")
                .noneMatch(w -> w.contains("already in Fynora"));
    }

    @Test
    @DisplayName("a statement whose own opening reconciles once its duplicate rows count keeps that opening")
    void openingBalanceCarryForward_notTriggeredByDuplicateSkips() throws Exception {
        User user = user();
        Account account = account(user, "Savings");
        // First statement: 28 Nov - 1 Dec. 10000 - 300 + 5000 = 14700.
        confirm(user, account, List.of(
                in(nov(29), "BOOK STORE", "300.00", "EXPENSE"),
                in(dec(1), "SALARY CREDIT", "5000.00", "INCOME")), "10000.00", "14700.00", nov(28), dec(1));

        // Second statement: 1-4 Dec, starting on the first's last day and re-listing its salary.
        // Its own opening, the balance before that salary, is 9700: 9700 + 5000 - 150 = 14550.
        ConfirmResponse response = confirm(user, account, List.of(
                flaggedAndUnticked(dec(1), "SALARY CREDIT", "5000.00", "INCOME"),
                in(dec(4), "COFFEE SHOP", "150.00", "EXPENSE")), "9700.00", "14550.00", dec(1), dec(4));
        StatementImport saved = statement(response);
        print("carry-forward", response, saved, balanceOf(account));

        assertThat(saved.getOpeningBalance()).isEqualByComparingTo("9700.00");
        assertThat(saved.getBalanceApplicationMode()).isEqualTo(StatementImport.BalanceApplicationMode.ABSOLUTE);
        assertThat(balanceOf(account)).isEqualByComparingTo("14550.00");
        assertThat(response.warnings())
                .contains("1 row(s) were already in Fynora, so they were not imported again.")
                .noneMatch(w -> w.contains("carried forward"))
                .noneMatch(w -> w.contains("rather than from the statement's stated closing balance"));
    }
}
