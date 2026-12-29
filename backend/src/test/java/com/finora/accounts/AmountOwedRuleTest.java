package com.finora.accounts;

import com.finora.entity.Account;
import com.finora.entity.StatementImport.BalanceApplicationMode;
import com.finora.repository.StatementImportRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class AmountOwedRuleTest {

    private final StatementImportRepository repository = mock(StatementImportRepository.class);
    private final AmountOwedRule rule = new AmountOwedRule(repository);
    private final UUID userId = UUID.randomUUID();
    private final List<StatementImportRepository.ImportMode> modes = new ArrayList<>();

    AmountOwedRuleTest() {
        when(repository.findImportModesForUser(any())).thenReturn(modes);
    }

    private Account account(Account.Type type) {
        Account a = new Account();
        ReflectionTestUtils.setField(a, "id", UUID.randomUUID());
        a.setUserId(userId);
        a.setAccountType(type);
        return a;
    }

    private void imported(Account a, BalanceApplicationMode mode) {
        StatementImportRepository.ImportMode m = mock(StatementImportRepository.ImportMode.class);
        when(m.getAccountId()).thenReturn(a.getId());
        when(m.getBalanceApplicationMode()).thenReturn(mode);
        modes.add(m);
    }


    @Test
    void knownWithAnchor() {
        Account card = account(Account.Type.CREDIT_CARD);
        card.setLastAbsoluteSetStatementId(UUID.randomUUID());
        imported(card, BalanceApplicationMode.ADDITIVE);
        assertThat(rule.unknownBalanceIds(userId, List.of(card))).isEmpty();
    }

    @Test
    void knownWithTypedAt() {
        Account card = account(Account.Type.CREDIT_CARD);
        card.setBalanceTypedAt(Instant.now());
        imported(card, BalanceApplicationMode.ADDITIVE);
        assertThat(rule.unknownBalanceIds(userId, List.of(card))).isEmpty();
    }

    @Test
    void knownWithBaseline() {
        Account card = account(Account.Type.CREDIT_CARD);
        card.setBalanceBaselineDate(LocalDate.of(2025, 3, 31));
        imported(card, BalanceApplicationMode.ADDITIVE);
        assertThat(rule.unknownBalanceIds(userId, List.of(card))).isEmpty();
    }

    /** Every type a person holds money or debt in, with and without statements that only added rows. */
    @ParameterizedTest
    @EnumSource(value = Account.Type.class, names = {"SAVINGS", "WALLET", "CREDIT_CARD"})
    void unknownWhenNothingStated(Account.Type type) {
        Account byHand = account(type);
        Account imported = account(type);
        imported(imported, BalanceApplicationMode.ADDITIVE);
        imported(imported, BalanceApplicationMode.COVERED);
        assertThat(rule.unknownBalanceIds(userId, List.of(byHand, imported)))
                .containsExactlyInAnyOrder(byHand.getId(), imported.getId());
        assertThat(rule.isUnknown(byHand)).isTrue();
        assertThat(rule.isUnknown(imported)).isTrue();
    }

    /** An old statement that set the balance and left no anchor is not second-guessed. */
    @ParameterizedTest
    @EnumSource(value = Account.Type.class, names = {"SAVINGS", "WALLET", "CREDIT_CARD"})
    void oldStatementThatSetTheBalanceStaysKnown(Account.Type type) {
        Account absolute = account(type);
        imported(absolute, BalanceApplicationMode.ADDITIVE);
        imported(absolute, BalanceApplicationMode.ABSOLUTE);
        Account legacy = account(type);
        imported(legacy, BalanceApplicationMode.UNKNOWN_LEGACY);
        assertThat(rule.unknownBalanceIds(userId, List.of(absolute, legacy))).isEmpty();
    }

    @ParameterizedTest
    @EnumSource(value = Account.Type.class, names = {"SAVINGS", "WALLET", "CREDIT_CARD"})
    void statedIsKnownForEveryType(Account.Type type) {
        Account typed = account(type);
        typed.setBalanceTypedAt(Instant.now());
        imported(typed, BalanceApplicationMode.ADDITIVE);
        assertThat(rule.unknownBalanceIds(userId, List.of(typed))).isEmpty();
    }

    @Test
    void investmentIsNeverUnknown() {
        assertThat(rule.unknownBalanceIds(userId, List.of(account(Account.Type.INVESTMENT)))).isEmpty();
    }

    /** The app makes this account itself, so the person is never told its balance is missing. */
    @Test
    void gmailReceiptsIsNeverUnknown() {
        Account bucket = account(Account.Type.SAVINGS);
        bucket.setName("Gmail receipts");
        assertThat(rule.unknownBalanceIds(userId, List.of(bucket))).isEmpty();
    }

    @Test
    void anotherAccountsStatementsDoNotCount() {
        Account card = account(Account.Type.CREDIT_CARD);
        Account other = account(Account.Type.CREDIT_CARD);
        imported(other, BalanceApplicationMode.ABSOLUTE);
        assertThat(rule.unknownBalanceIds(userId, List.of(card, other))).containsExactly(card.getId());
    }

    @Test
    void noQueryWhenEveryBalanceIsStated() {
        Account typedCard = account(Account.Type.CREDIT_CARD);
        typedCard.setBalanceTypedAt(Instant.now());
        assertThat(rule.unknownBalanceIds(userId, List.of(account(Account.Type.INVESTMENT), typedCard))).isEmpty();
        verifyNoInteractions(repository);
    }

    @Test
    void theResultAnswersContainsForAnUnsavedAccount() {
        Account unsaved = new Account();
        unsaved.setAccountType(Account.Type.SAVINGS);
        assertThat(rule.unknownBalanceIds(userId, List.of(unsaved)).contains(unsaved.getId())).isFalse();
    }
}
