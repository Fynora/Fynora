package com.finora.transactions;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.people.PeopleService;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** People spec Part 9: the list narrowed to everything with one person ({@code personOf}). */
class PersonPaymentsIT extends AbstractIntegrationTest {

    private static final String FRIEND = "vpa:friend.sample";

    @Autowired private TransactionService transactionService;
    @Autowired private PeopleService people;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private org.springframework.jdbc.core.JdbcTemplate jdbc;

    private UUID userId;
    private UUID accountId;
    private LocalDate nextDate = LocalDate.of(2026, 11, 28);

    @BeforeEach
    void setUp() {
        userId = user();
        accountId = account(userId);
    }

    @Test
    void listsEveryPaymentWithThatPersonBothWaysAndNoOneElses() {
        Transaction sent = row(Transaction.Type.EXPENSE, 100, FRIEND);
        Transaction received = row(Transaction.Type.INCOME, 250, FRIEND);
        Transaction refund = row(Transaction.Type.INCOME, 40, FRIEND);
        status(refund, Transaction.ReconciliationStatus.REFUND);
        Transaction reversal = row(Transaction.Type.INCOME, 41, FRIEND);
        status(reversal, Transaction.ReconciliationStatus.REVERSAL);
        Transaction transfer = row(Transaction.Type.EXPENSE, 60, FRIEND);
        transfer.setTransfer(true);
        transactionRepository.save(transfer);
        Transaction duplicate = row(Transaction.Type.EXPENSE, 100, FRIEND);
        status(duplicate, Transaction.ReconciliationStatus.DUPLICATE);
        row(Transaction.Type.EXPENSE, 70, "vpa:someone.else");
        row(Transaction.Type.EXPENSE, 80, null);

        // What the plain list shows for them: a duplicate is in it, tagged, and no total counts it.
        assertThat(ids(request(sent.getId()))).containsExactlyInAnyOrder(
                sent.getId(), received.getId(), refund.getId(), reversal.getId(), transfer.getId(), duplicate.getId());
        // From any of their payments, not only the one the person page sends.
        assertThat(ids(request(received.getId()))).hasSize(6);
    }

    @Test
    void neverListsAnotherUsersPaymentsWithTheSamePerson() {
        Transaction mine = row(Transaction.Type.EXPENSE, 100, FRIEND);
        UUID other = user();
        Transaction theirs = row(other, account(other), Transaction.Type.EXPENSE, 900, FRIEND);

        assertThat(ids(request(mine.getId()))).containsExactly(mine.getId());
        assertThat(ids(request(theirs.getId()))).isEmpty();
        assertThat(ids(request(UUID.randomUUID()))).isEmpty();
    }

    @Test
    void aPaymentWhoseKeyNamesNoOnePersonListsNothing() {
        Transaction cut = row(Transaction.Type.EXPENSE, 100, "cut:samplepay.12");
        row(Transaction.Type.EXPENSE, 120, "cut:samplepay.12");
        Transaction none = row(Transaction.Type.EXPENSE, 100, null);
        Transaction blank = row(Transaction.Type.EXPENSE, 100, " ");

        assertThat(ids(request(cut.getId()))).isEmpty();
        assertThat(ids(request(none.getId()))).isEmpty();
        assertThat(ids(request(blank.getId()))).isEmpty();
    }

    @Test
    void leavesOutADeletedAccountAndStillWorksFromADeletedPayment() {
        Transaction kept = row(Transaction.Type.EXPENSE, 100, FRIEND);
        Transaction deleted = row(Transaction.Type.EXPENSE, 110, FRIEND);
        row(Transaction.Type.EXPENSE, 130, "vpa:someone.else");
        UUID closing = account(userId);
        row(userId, closing, Transaction.Type.EXPENSE, 120, FRIEND);
        transactionRepository.deleteById(deleted.getId());
        accountRepository.deleteById(closing);

        assertThat(ids(request(deleted.getId()))).containsExactly(kept.getId());
    }

    @Test
    void theOtherFiltersNarrowIt() {
        Transaction sent = row(Transaction.Type.EXPENSE, 100, FRIEND);
        Transaction received = row(Transaction.Type.INCOME, 250, FRIEND);
        row(Transaction.Type.EXPENSE, 70, "vpa:someone.else");
        row(Transaction.Type.INCOME, 75, "vpa:someone.else");

        assertThat(ids(filter(sent.getId(), "INCOME", "date", "desc", null, 20))).containsExactly(received.getId());
        assertThat(ids(filter(received.getId(), "EXPENSE", "date", "desc", null, 20))).containsExactly(sent.getId());
    }

    @Test
    void scrollsOnFromARowInEveryOrder() {
        List<Transaction> rows = new ArrayList<>();
        for (int i = 0; i < 7; i++) {
            rows.add(row(i % 2 == 0 ? Transaction.Type.EXPENSE : Transaction.Type.INCOME, 100 + i, FRIEND));
            row(Transaction.Type.EXPENSE, 100 + i, "vpa:someone.else");
        }
        UUID any = rows.get(3).getId();
        for (String field : List.of("date", "amount")) {
            for (String dir : List.of("asc", "desc")) {
                List<UUID> whole = ids(filter(any, null, field, dir, null, 20));
                assertThat(whole).hasSize(7);
                List<UUID> scrolled = new ArrayList<>(ids(filter(any, null, field, dir, null, 3)));
                for (int guard = 0; guard < 5; guard++) {
                    List<UUID> next = ids(filter(any, null, field, dir, scrolled.get(scrolled.size() - 1), 3));
                    if (next.isEmpty()) break;
                    scrolled.addAll(next);
                }
                assertThat(scrolled).as(field + " " + dir).isEqualTo(whole);
            }
        }
    }

    @Test
    void seeAllStillKeepsOnlyOneDirectionAndWhatItCounts() {
        Transaction sent = row(Transaction.Type.EXPENSE, 100, FRIEND);
        row(Transaction.Type.INCOME, 250, FRIEND);
        Transaction transfer = row(Transaction.Type.EXPENSE, 60, FRIEND);
        transfer.setTransfer(true);
        transactionRepository.save(transfer);

        var payeeOf = new TransactionDto.FilterRequest(null, null, null, null, null, null, null, null, null,
                0, 20, "date", "desc", null, null, sent.getId(), null);
        assertThat(ids(payeeOf)).containsExactly(sent.getId());
        // Both sent (no client does): the narrower one, whose count was promised, stands.
        var both = new TransactionDto.FilterRequest(null, null, null, null, null, null, null, null, null,
                0, 20, "date", "desc", null, null, sent.getId(), sent.getId());
        assertThat(ids(both)).containsExactly(sent.getId());
    }

    @Test
    void everySpellingOfAJoinedPersonIsListed() {
        Transaction a = row(Transaction.Type.EXPENSE, 100, FRIEND);
        Transaction b = row(Transaction.Type.INCOME, 200, "name:sample friend");
        jdbc.update("INSERT INTO payee_joins (user_id, payee_key, main_key) VALUES (?, ?, ?)", userId, "name:sample friend", FRIEND);

        assertThat(ids(request(a.getId()))).containsExactlyInAnyOrder(a.getId(), b.getId());
        assertThat(ids(request(b.getId()))).containsExactlyInAnyOrder(a.getId(), b.getId());
    }

    @Test
    void aPaymentSaidToBeTheirsIsListed_fromEitherSide() {
        Transaction theirs = row(Transaction.Type.EXPENSE, 100, FRIEND);
        Transaction unclear = row(Transaction.Type.EXPENSE, 300, "cut:samplepay.12");
        Transaction sameCut = row(Transaction.Type.EXPENSE, 310, "cut:samplepay.12");
        people.choosePerson(userId, unclear.getId(), new com.finora.people.PeopleDtos.ChoosePersonRequest(FRIEND, null));

        assertThat(ids(request(theirs.getId()))).containsExactlyInAnyOrder(theirs.getId(), unclear.getId());
        assertThat(ids(request(unclear.getId()))).containsExactlyInAnyOrder(theirs.getId(), unclear.getId());
        assertThat(ids(request(sameCut.getId()))).isEmpty();
    }

    @Test
    void aPersonTypedInByNameListsTheirPayments_underTheirName() {
        Transaction one = row(Transaction.Type.EXPENSE, 300, "cut:samplepay.12");
        Transaction two = row(Transaction.Type.INCOME, 100, null);
        String asha = people.choosePerson(userId, one.getId(), new com.finora.people.PeopleDtos.ChoosePersonRequest(null, "Asha"))
                .person().personKey();
        people.choosePerson(userId, two.getId(), new com.finora.people.PeopleDtos.ChoosePersonRequest(asha, null));

        var listed = transactionService.search(userId, request(two.getId())).content();
        assertThat(listed).extracting(TransactionDto::id).containsExactlyInAnyOrder(one.getId(), two.getId());
        assertThat(listed).extracting(TransactionDto::personName).containsOnly("Asha");
    }

    /** A payment said to be someone's is titled as that person in the list, as the person page names
     *  them: the bank's name when the user gave none (its own bank line names no one). */
    @Test
    void aChosenPaymentIsTitledAsItsPerson_evenUnderTheBanksName() {
        Transaction theirs = row(Transaction.Type.EXPENSE, 100, FRIEND);
        theirs.setMerchant("SAMPLE FRIEND");
        transactionRepository.save(theirs);
        Transaction unclear = row(Transaction.Type.EXPENSE, 300, "cut:samplepay.12");
        unclear.setDescription("UPI/CUT/300");
        transactionRepository.save(unclear);
        people.choosePerson(userId, unclear.getId(), new com.finora.people.PeopleDtos.ChoosePersonRequest(FRIEND, null));
        String label = people.personOf(userId, unclear.getId()).label();

        var byId = transactionService.search(userId, filter(null, null, "date", "desc", null, 20)).content().stream()
                .collect(java.util.stream.Collectors.toMap(TransactionDto::id, d -> String.valueOf(d.personName())));
        assertThat(byId).containsEntry(unclear.getId(), label);
        // Their own payment's bank line already names them: unchanged.
        assertThat(byId).containsEntry(theirs.getId(), "null");
    }

    /** What the list titles a row is what a search for it finds: a payment said to be someone's is found
     *  by their name, typed in or the bank's, and a UPI id joined to a typed-in person by theirs. */
    @Test
    void aChosenOrJoinedPaymentIsFoundByItsPersonsName() {
        Transaction friends = row(Transaction.Type.EXPENSE, 100, FRIEND);
        friends.setMerchant("SAMPLE FRIEND");
        transactionRepository.save(friends);
        Transaction toFriend = unclearRow(300, "UPI/CUT/300");
        people.choosePerson(userId, toFriend.getId(), new com.finora.people.PeopleDtos.ChoosePersonRequest(FRIEND, null));
        Transaction toAsha = unclearRow(310, "UPI/CUT/310");
        String asha = people.choosePerson(userId, toAsha.getId(), new com.finora.people.PeopleDtos.ChoosePersonRequest(null, "Asha Sample"))
                .person().personKey();
        Transaction ashasUpi = row(Transaction.Type.INCOME, 120, "vpa:asha.sample.k");
        ashasUpi.setDescription("UPI/ASHA K/120");
        transactionRepository.save(ashasUpi);
        jdbc.update("INSERT INTO payee_joins (user_id, payee_key, main_key) VALUES (?, ?, ?)", userId, "vpa:asha.sample.k", asha);
        Transaction someoneElse = unclearRow(320, "UPI/CUT/320");

        assertThat(ids(keyword("asha sample"))).containsExactlyInAnyOrder(toAsha.getId(), ashasUpi.getId());
        assertThat(ids(keyword("sample friend"))).contains(friends.getId(), toFriend.getId())
                .doesNotContain(someoneElse.getId(), toAsha.getId());
    }

    @Test
    void eachRowSaysWhetherTheUserCanSayWhoseItIs() {
        Transaction clear = row(Transaction.Type.EXPENSE, 100, FRIEND);
        Transaction unclear = row(Transaction.Type.INCOME, 300, "cut:samplepay.12");
        Transaction noKey = row(Transaction.Type.EXPENSE, 200, null);
        Transaction transfer = row(Transaction.Type.EXPENSE, 250, null);
        status(transfer, Transaction.ReconciliationStatus.TRANSFER);
        Transaction chosenThenClear = row(Transaction.Type.EXPENSE, 400, "cut:samplepay.12");
        people.choosePerson(userId, chosenThenClear.getId(), new com.finora.people.PeopleDtos.ChoosePersonRequest(FRIEND, null));
        // A later key rule names one payee: the choice is still there to change or undo.
        chosenThenClear.setCounterpartyKey("vpa:sample.later");
        transactionRepository.save(chosenThenClear);

        var byId = transactionService.search(userId, filter(null, null, "date", "desc", null, 20)).content().stream()
                .collect(java.util.stream.Collectors.toMap(TransactionDto::id, TransactionDto::canChoosePerson));
        assertThat(byId).containsEntry(clear.getId(), false)
                .containsEntry(unclear.getId(), true)
                .containsEntry(noKey.getId(), true)
                .containsEntry(transfer.getId(), false)
                .containsEntry(chosenThenClear.getId(), true);
    }

    /** Ideas 5 (2026-12-06 design): a row carries its person's tag, so the apps can say "Cook" where they
     *  said "Person". Joined spellings and payments said to be theirs carry it too; a row the user calls a
     *  business, and another user's row, never do. */
    @Test
    void rowsCarryTheirPersonsTag() {
        Transaction cooks = row(Transaction.Type.EXPENSE, 3000, "vpa:sample.cook");
        Transaction cooksOther = row(Transaction.Type.EXPENSE, 2900, "vpa:sample.cook2");
        jdbc.update("INSERT INTO payee_joins (user_id, payee_key, main_key) VALUES (?, ?, ?)",
                userId, "vpa:sample.cook2", "vpa:sample.cook");
        Transaction asBusiness = row(Transaction.Type.EXPENSE, 50, "vpa:sample.cook");
        asBusiness.setCounterpartyType(CounterpartyType.BUSINESS);
        transactionRepository.save(asBusiness);
        Transaction mothers = row(Transaction.Type.INCOME, 500, "vpa:sample.mother");
        Transaction untagged = row(Transaction.Type.EXPENSE, 70, "vpa:someone.else");
        Transaction unclear = unclearRow(300, "UPI/CUT/300");
        UUID other = user();
        Transaction theirs = row(other, account(other), Transaction.Type.EXPENSE, 900, "vpa:sample.cook");
        people.setPersonSettings(userId, new com.finora.people.PeopleDtos.PersonSettingsRequest(
                "vpa:sample.cook", null, com.finora.people.PersonRelationship.COOK, null));
        people.setPersonSettings(userId, new com.finora.people.PeopleDtos.PersonSettingsRequest("vpa:sample.mother", true));
        people.choosePerson(userId, unclear.getId(), new com.finora.people.PeopleDtos.ChoosePersonRequest("vpa:sample.cook", null));

        var byId = new java.util.HashMap<UUID, com.finora.people.PersonRelationship>();
        transactionService.search(userId, filter(null, null, "date", "desc", null, 50)).content()
                .forEach(d -> byId.put(d.id(), d.relationship()));
        assertThat(byId).containsEntry(cooks.getId(), com.finora.people.PersonRelationship.COOK)
                .containsEntry(cooksOther.getId(), com.finora.people.PersonRelationship.COOK)
                .containsEntry(unclear.getId(), com.finora.people.PersonRelationship.COOK)
                // The old family switch reads as Relative, as on the person page.
                .containsEntry(mothers.getId(), com.finora.people.PersonRelationship.RELATIVE)
                .containsEntry(asBusiness.getId(), null)
                .containsEntry(untagged.getId(), null);
        assertThat(transactionService.search(other, filter(null, null, "date", "desc", null, 50)).content())
                .filteredOn(d -> d.id().equals(theirs.getId())).singleElement().extracting(TransactionDto::relationship).isNull();
    }

    private List<UUID> ids(TransactionDto.FilterRequest f) {
        return transactionService.search(userId, f).content().stream().map(TransactionDto::id).toList();
    }

    private Transaction unclearRow(int amount, String description) {
        Transaction t = row(Transaction.Type.EXPENSE, amount, "cut:samplepay.12");
        t.setDescription(description);
        t.setCounterpartyType(CounterpartyType.UNKNOWN);
        return transactionRepository.save(t);
    }

    private static TransactionDto.FilterRequest keyword(String q) {
        return new TransactionDto.FilterRequest(null, null, null, null, null, null, null, null, q,
                0, 50, "date", "desc", null, null, null, null);
    }

    private static TransactionDto.FilterRequest request(UUID personOf) {
        return filter(personOf, null, "date", "desc", null, 20);
    }

    private static TransactionDto.FilterRequest filter(UUID personOf, String type, String field, String dir, UUID after, int size) {
        return new TransactionDto.FilterRequest(null, null, type, null, null, null, null, null, null,
                0, size, field, dir, null, after, null, personOf);
    }

    private UUID user() {
        User u = new User();
        u.setEmail("person-payments-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Person Payments User");
        return userRepository.save(u).getId();
    }

    private UUID account(UUID owner) {
        Account a = new Account();
        a.setUserId(owner);
        a.setName("Savings " + UUID.randomUUID());
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(10000));
        return accountRepository.save(a).getId();
    }

    private Transaction row(Transaction.Type type, int amount, String key) {
        return row(userId, accountId, type, amount, key);
    }

    private Transaction row(UUID owner, UUID account, Transaction.Type type, int amount, String key) {
        Transaction t = new Transaction();
        t.setUserId(owner);
        t.setAccountId(account);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(nextDate);
        nextDate = nextDate.minusDays(1);
        t.setDescription("UPI/SAMPLE FRIEND/" + amount);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        return transactionRepository.save(t);
    }

    private void status(Transaction t, Transaction.ReconciliationStatus status) {
        t.setReconciliationStatus(status);
        transactionRepository.save(t);
    }
}
