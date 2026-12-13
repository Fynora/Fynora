package com.finora.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** /api/v1/people over HTTP: the session decides whose rows these are. */
class PeopleControllerIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private org.springframework.jdbc.core.JdbcTemplate jdbc;
    private final ObjectMapper mapper = new ObjectMapper();

    private User createUser() {
        User user = new User();
        user.setEmail("people-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("People IT User");
        user.setAccountScope(User.SCOPE_USER);
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    private HttpHeaders bearerFor(User user) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return headers;
    }

    private Transaction txn(User owner, Transaction.Type type, int amount, String key) {
        Account a = new Account();
        a.setUserId(owner.getId());
        a.setName("People IT Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(1000));
        UUID accountId = accountRepository.save(a).getId();
        Transaction t = new Transaction();
        t.setUserId(owner.getId());
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(LocalDate.of(2026, 9, 1));
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private ResponseEntity<String> post(User user, String path, String body) {
        return restTemplate.exchange("/api/v1/people" + path, HttpMethod.POST, new HttpEntity<>(body, bearerFor(user)), String.class);
    }

    /** Part 16: an event over HTTP -- create, tag a payment, read it back, find it from the payment. */
    @Test
    void eventsOverHttp() throws Exception {
        User user = createUser();
        Transaction hotel = txn(user, Transaction.Type.EXPENSE, 6000, "vpa:beach.shack");
        ResponseEntity<String> made = post(user, "/events", "{\"name\":\"Goa trip\"}");
        assertThat(made.getStatusCode()).isEqualTo(HttpStatus.OK);
        String eventId = mapper.readTree(made.getBody()).get("data").get("id").asText();

        ResponseEntity<String> tagged = restTemplate.exchange("/api/v1/people/events/" + eventId + "/bills", HttpMethod.PUT,
                new HttpEntity<>("{\"billIds\":[\"" + hotel.getId() + "\"],\"move\":false}", bearerFor(user)), String.class);
        assertThat(tagged.getStatusCode()).isEqualTo(HttpStatus.OK);

        JsonNode ref = mapper.readTree(get(user, "/events/of-bill/" + hotel.getId()).getBody()).get("data");
        assertThat(ref.get("id").asText()).isEqualTo(eventId);
        assertThat(ref.get("name").asText()).isEqualTo("Goa trip");
        JsonNode list = mapper.readTree(get(user, "/events").getBody()).get("data");
        assertThat(list).hasSize(1);
        assertThat(list.get(0).get("billCount").asInt()).isEqualTo(1);

        // No name, and an empty list of payments, are refused before anything is saved.
        assertThat(post(user, "/events", "{}").getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(restTemplate.exchange("/api/v1/people/events/" + eventId + "/bills", HttpMethod.PUT,
                new HttpEntity<>("{\"billIds\":[],\"move\":false}", bearerFor(user)), String.class).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void linkAShareAndSeeItOnTheBill() throws Exception {
        User user = createUser();
        Transaction bill = txn(user, Transaction.Type.EXPENSE, 3000, "vpa:owner.b");
        Transaction credit = txn(user, Transaction.Type.INCOME, 1000, "vpa:flatmate.a");
        ResponseEntity<String> linked = post(user, "/shares",
                "{\"creditId\":\"" + credit.getId() + "\",\"billId\":\"" + bill.getId() + "\"}");
        assertThat(linked.getStatusCode()).isEqualTo(HttpStatus.OK);
        ResponseEntity<String> shares = restTemplate.exchange("/api/v1/people/bills/" + bill.getId() + "/shares",
                HttpMethod.GET, new HttpEntity<>(bearerFor(user)), String.class);
        JsonNode data = mapper.readTree(shares.getBody()).get("data");
        assertThat(data).hasSize(1);
        assertThat(data.get(0).get("amount").decimalValue()).isEqualByComparingTo("1000");
    }

    /** People spec Part 11: several credits to one bill in one call. */
    @Test
    void linkSeveralSharesAtOnce() throws Exception {
        User user = createUser();
        Transaction bill = txn(user, Transaction.Type.EXPENSE, 3000, "vpa:owner.b");
        Transaction a = txn(user, Transaction.Type.INCOME, 1000, "vpa:flatmate.a");
        Transaction b = txn(user, Transaction.Type.INCOME, 2500, "vpa:flatmate.b");
        ResponseEntity<String> linked = post(user, "/shares/batch",
                "{\"billId\":\"" + bill.getId() + "\",\"creditIds\":[\"" + a.getId() + "\",\"" + b.getId() + "\"]}");
        assertThat(linked.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode data = mapper.readTree(linked.getBody()).get("data");
        assertThat(data).hasSize(2);
        assertThat(data.get(0).get("amount").decimalValue()).isEqualByComparingTo("1000");
        assertThat(data.get(1).get("amount").decimalValue()).isEqualByComparingTo("2000");
    }

    @Test
    void linkSeveralSharesNeedsAtLeastOne() {
        User user = createUser();
        Transaction bill = txn(user, Transaction.Type.EXPENSE, 3000, "vpa:owner.b");
        assertThat(post(user, "/shares/batch", "{\"billId\":\"" + bill.getId() + "\",\"creditIds\":[]}").getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
    }

    /** At most 50 in one call, and no empty id; neither links anything. */
    @Test
    void linkSeveralSharesRefusesMoreThanFiftyOrAMissingId() {
        User user = createUser();
        Transaction bill = txn(user, Transaction.Type.EXPENSE, 3000, "vpa:owner.b");
        Transaction credit = txn(user, Transaction.Type.INCOME, 1000, "vpa:flatmate.a");
        String fiftyOne = String.join(",", java.util.Collections.nCopies(51, "\"" + credit.getId() + "\""));
        assertThat(post(user, "/shares/batch", "{\"billId\":\"" + bill.getId() + "\",\"creditIds\":[" + fiftyOne + "]}")
                .getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(post(user, "/shares/batch", "{\"billId\":\"" + bill.getId() + "\",\"creditIds\":[\"" + credit.getId() + "\",null]}")
                .getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        String fifty = String.join(",", java.util.Collections.nCopies(50, "\"" + credit.getId() + "\""));
        assertThat(post(user, "/shares/batch", "{\"billId\":\"" + bill.getId() + "\",\"creditIds\":[" + fifty + "]}")
                .getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    void anotherUsersTransactionIs404() {
        User owner = createUser();
        Transaction bill = txn(owner, Transaction.Type.EXPENSE, 3000, "vpa:owner.b");
        Transaction credit = txn(owner, Transaction.Type.INCOME, 1000, "vpa:flatmate.a");
        ResponseEntity<String> response = post(createUser(), "/shares",
                "{\"creditId\":\"" + credit.getId() + "\",\"billId\":\"" + bill.getId() + "\"}");
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void aSenderNamedByAWeakKeyIs422() {
        User user = createUser();
        Transaction credit = txn(user, Transaction.Type.INCOME, 1000, "cut:abc");
        ResponseEntity<String> response = post(user, "/entries",
                "{\"txnId\":\"" + credit.getId() + "\",\"direction\":\"PAID_BACK\"}");
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
    }

    @Test
    void suggestionsAskAboutAShareAndForgetItOnceAcknowledged() throws Exception {
        User user = createUser();
        Transaction credit = txn(user, Transaction.Type.INCOME, 800, "vpa:friend.k");
        credit.setCounterpartyType(com.finora.util.CounterpartyType.PERSON);
        credit.setTxnDate(LocalDate.now().minusDays(1));
        credit.setDescription("UPI/vpa:friend.k/dinner share");
        transactionRepository.save(credit);

        JsonNode items = suggestions(user).get("items");
        assertThat(items).hasSize(1);
        assertThat(items.get(0).get("kind").asText()).isEqualTo("SHARE_CHECK");
        assertThat(items.get(0).get("txnId").asText()).isEqualTo(credit.getId().toString());

        restTemplate.exchange("/api/v1/insights/acknowledgements", HttpMethod.POST, new HttpEntity<>(
                "{\"kind\":\"SHARE_CHECK\",\"itemKey\":\"" + credit.getId() + "\"}", bearerFor(user)), String.class);
        assertThat(suggestions(user).get("items")).isEmpty();
    }

    /** The JSON the apps read for one payment's row, field for field: an unclear payee is not
     *  trackable and names no one; a clear one names the person and, once answered, the answer. */
    @Test
    void aPaymentRowSaysWhetherItsPersonCanBeTrackedAndWhatWasAnswered() throws Exception {
        User user = createUser();
        Transaction unclear = txn(user, Transaction.Type.EXPENSE, 500, "masked:1234@ybl");
        JsonNode row = mapper.readTree(get(user, "/transactions/" + unclear.getId()).getBody()).get("data");
        assertThat(row.get("trackable").asBoolean()).isFalse();
        assertThat(row.get("person").isNull()).isTrue();
        assertThat(row.get("answer").isNull()).isTrue();

        Transaction clear = txn(user, Transaction.Type.EXPENSE, 500, "vpa:friend.k");
        assertThat(post(user, "/entries", "{\"txnId\":\"" + clear.getId() + "\",\"direction\":\"LENT\"}").getStatusCode())
                .isEqualTo(HttpStatus.OK);
        row = mapper.readTree(get(user, "/transactions/" + clear.getId()).getBody()).get("data");
        assertThat(row.get("trackable").asBoolean()).isTrue();
        assertThat(row.get("person").get("personKey").asText()).isEqualTo("vpa:friend.k");
        assertThat(row.get("answer").get("direction").asText()).isEqualTo("LENT");
        assertThat(row.get("answer").get("amount").decimalValue()).isEqualByComparingTo("500");
        assertThat(row.get("answer").get("id").asText()).isNotBlank();
    }

    /** The person page's history line carries its answer's id, and deleting by that id undoes it. */
    @Test
    void aPersonTimelineLineCarriesItsEntryIdAndUndoesByIt() throws Exception {
        User user = createUser();
        Transaction lent = txn(user, Transaction.Type.EXPENSE, 500, "vpa:friend.k");
        JsonNode entry = mapper.readTree(post(user, "/entries", "{\"txnId\":\"" + lent.getId() + "\",\"direction\":\"LENT\"}").getBody()).get("data");
        JsonNode line = mapper.readTree(get(user, "/person?key=vpa:friend.k").getBody()).get("data").get("timeline").get(0);
        assertThat(line.get("entryId").asText()).isEqualTo(entry.get("id").asText());

        assertThat(restTemplate.exchange("/api/v1/people/entries/" + line.get("entryId").asText(), HttpMethod.DELETE,
                new HttpEntity<>(bearerFor(user)), String.class).getStatusCode().is2xxSuccessful()).isTrue();
        JsonNode after = mapper.readTree(get(user, "/person?key=vpa:friend.k").getBody()).get("data");
        assertThat(after.get("timeline").size()).isZero();
    }

    @Test
    void aPaymentRowOfAnotherUsersPaymentIs404() {
        Transaction bill = txn(createUser(), Transaction.Type.EXPENSE, 500, "vpa:friend.k");
        assertThat(get(createUser(), "/transactions/" + bill.getId()).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
    }

    /** The sentence the apps show as-is when a loan answer is refused for an unclear payee. */
    /** Money that is someone's share of a bill: the row says how much is shared, and a whole answer is
     *  refused in plain words instead of deleting the share. */
    @Test
    void sharedMoneyIsReportedAndAWholeAnswerIsRefused() throws Exception {
        User user = createUser();
        Transaction bill = txn(user, Transaction.Type.EXPENSE, 900, "vpa:cafe.x");
        Transaction credit = txn(user, Transaction.Type.INCOME, 1000, "vpa:friend.k");
        assertThat(post(user, "/shares", "{\"creditId\":\"" + credit.getId() + "\",\"billId\":\"" + bill.getId()
                + "\",\"amount\":300}").getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode row = mapper.readTree(get(user, "/transactions/" + credit.getId()).getBody()).get("data");
        assertThat(row.get("shared").decimalValue()).isEqualByComparingTo("300");

        ResponseEntity<String> refused = post(user, "/entries", "{\"txnId\":\"" + credit.getId() + "\",\"direction\":\"PAID_BACK\"}");
        assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
        assertThat(refused.getBody()).contains("TXN_017")
                .contains("This money is linked as a share of a bill. Undo that share first, or answer only what's left.");
    }

    /** What the web Ledger's Total Spent card subtracts so it counts spending as Reports do: a lent
     *  payment counts nothing, a shared bill counts only the user's part. */
    @Test
    void spendingAdjustmentsNameTheLentPaymentAndTheSharedPart() throws Exception {
        User user = createUser();
        Transaction lent = txn(user, Transaction.Type.EXPENSE, 500, "vpa:friend.k");
        assertThat(post(user, "/entries", "{\"txnId\":\"" + lent.getId() + "\",\"direction\":\"LENT\"}").getStatusCode())
                .isEqualTo(HttpStatus.OK);
        Transaction bill = txn(user, Transaction.Type.EXPENSE, 900, "vpa:cafe.x");
        Transaction credit = txn(user, Transaction.Type.INCOME, 300, "vpa:flatmate.a");
        assertThat(post(user, "/shares", "{\"creditId\":\"" + credit.getId() + "\",\"billId\":\"" + bill.getId() + "\"}")
                .getStatusCode()).isEqualTo(HttpStatus.OK);

        JsonNode data = mapper.readTree(get(user, "/spending-adjustments").getBody()).get("data");
        assertThat(mapper.convertValue(data.get("notSpending"), java.util.List.class)).contains(lent.getId().toString());
        assertThat(data.get("sharedByBill").get(bill.getId().toString()).decimalValue()).isEqualByComparingTo("300");
        assertThat(data.get("sharedByBill").has(lent.getId().toString())).isFalse();
    }

    @Test
    void spendingAdjustmentsAreEmptyForAUserWithNoPeopleAnswers() throws Exception {
        JsonNode data = mapper.readTree(get(createUser(), "/spending-adjustments").getBody()).get("data");
        assertThat(data.get("notSpending").size()).isZero();
        assertThat(data.get("sharedByBill").size()).isZero();
    }

    /** Settling in cash what the user owes, over HTTP; the payment row carries the balance. */
    @Test
    void settleCashWhenOwingOverHttp() throws Exception {
        User user = createUser();
        Transaction borrowed = txn(user, Transaction.Type.INCOME, 500, "vpa:friend.k");
        assertThat(post(user, "/entries", "{\"txnId\":\"" + borrowed.getId() + "\",\"direction\":\"BORROWED\"}").getStatusCode())
                .isEqualTo(HttpStatus.OK);
        Transaction bill = txn(user, Transaction.Type.EXPENSE, 200, "vpa:friend.k");
        JsonNode row = mapper.readTree(get(user, "/transactions/" + bill.getId()).getBody()).get("data");
        assertThat(row.get("owedToUser").decimalValue()).isEqualByComparingTo("-500");

        assertThat(post(user, "/settle", "{\"personKey\":\"vpa:friend.k\",\"how\":\"CASH\"}").getStatusCode().is2xxSuccessful()).isTrue();
        JsonNode person = mapper.readTree(get(user, "/person?key=vpa:friend.k").getBody()).get("data");
        assertThat(person.get("owedToUser").decimalValue()).isEqualByComparingTo("0");
    }

    /** The new questions go only to an app that asks for them (an older app would crash on them), and
     *  "Got it" on each saves. Dated today, so the 90-day question window never ages this test out. */
    @Test
    void newKindsOnlyForAnAppThatAsks() throws Exception {
        User user = createUser();
        Transaction borrowed = txn(user, Transaction.Type.INCOME, 500, "vpa:friend.k");
        borrowed.setTxnDate(LocalDate.now());
        borrowed.setCounterpartyType(com.finora.util.CounterpartyType.PERSON);
        transactionRepository.save(borrowed);
        assertThat(post(user, "/entries", "{\"txnId\":\"" + borrowed.getId() + "\",\"direction\":\"BORROWED\"}").getStatusCode())
                .isEqualTo(HttpStatus.OK);
        Transaction repaid = txn(user, Transaction.Type.EXPENSE, 300, "vpa:friend.k");
        repaid.setTxnDate(LocalDate.now());
        repaid.setCounterpartyType(com.finora.util.CounterpartyType.PERSON);
        transactionRepository.save(repaid);

        assertThat(suggestions(user).get("items").findValuesAsText("kind")).doesNotContain("REPAY_CHECK", "SETTLE_OWED");
        JsonNode asked = mapper.readTree(get(user, "/suggestions?also=REPAY_CHECK,SETTLE_OWED,SOMETHING_ELSE").getBody())
                .get("data").get("items");
        assertThat(asked.findValuesAsText("kind")).contains("REPAY_CHECK");

        for (String kind : List.of("REPAY_CHECK", "SETTLE_OWED")) {
            String key = kind.equals("REPAY_CHECK") ? repaid.getId().toString() : "vpa:friend.k|x";
            assertThat(restTemplate.exchange("/api/v1/insights/acknowledgements", HttpMethod.POST, new HttpEntity<>(
                    "{\"kind\":\"" + kind + "\",\"itemKey\":\"" + key + "\"}", bearerFor(user)), String.class)
                    .getStatusCode().is2xxSuccessful()).isTrue();
        }
        JsonNode after = mapper.readTree(get(user, "/suggestions?also=REPAY_CHECK").getBody()).get("data").get("items");
        assertThat(after.findValuesAsText("kind")).doesNotContain("REPAY_CHECK");
    }

    /** Insights' "To look at" on the web reads /insights/look-at, not /people/suggestions: it takes the
     *  same opt-in, and without it sends what it always did. */
    @Test
    void lookAtCarriesTheNewKindsOnlyForAnAppThatAsks() throws Exception {
        User user = createUser();
        Transaction borrowed = txn(user, Transaction.Type.INCOME, 500, "vpa:friend.k");
        borrowed.setTxnDate(LocalDate.now());
        borrowed.setCounterpartyType(com.finora.util.CounterpartyType.PERSON);
        transactionRepository.save(borrowed);
        assertThat(post(user, "/entries", "{\"txnId\":\"" + borrowed.getId() + "\",\"direction\":\"BORROWED\"}").getStatusCode())
                .isEqualTo(HttpStatus.OK);
        Transaction repaid = txn(user, Transaction.Type.EXPENSE, 300, "vpa:friend.k");
        repaid.setTxnDate(LocalDate.now());
        repaid.setCounterpartyType(com.finora.util.CounterpartyType.PERSON);
        transactionRepository.save(repaid);

        assertThat(lookAtKinds(user, "")).doesNotContain("REPAY_CHECK");
        assertThat(lookAtKinds(user, "?also=REPAY_CHECK,SETTLE_OWED")).contains("REPAY_CHECK");
    }

    private List<String> lookAtKinds(User user, String query) throws Exception {
        ResponseEntity<String> response = restTemplate.exchange("/api/v1/insights/look-at" + query, HttpMethod.GET,
                new HttpEntity<>(bearerFor(user)), String.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(response.getBody()).get("data").get("rows").findValuesAsText("kind");
    }

    /** "Yes, paid back" over HTTP: one request answers both payments, and says so with lentEntryId. */
    @Test
    void paidBackWithLentTxnOverHttp() throws Exception {
        User user = createUser();
        Transaction lent = txn(user, Transaction.Type.EXPENSE, 700, "vpa:friend.k");
        Transaction credit = txn(user, Transaction.Type.INCOME, 700, "vpa:friend.k");

        ResponseEntity<String> both = post(user, "/entries", "{\"txnId\":\"" + credit.getId()
                + "\",\"direction\":\"PAID_BACK\",\"lentTxnId\":\"" + lent.getId() + "\"}");
        assertThat(both.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(mapper.readTree(both.getBody()).get("data").get("lentEntryId").isNull()).isFalse();
        JsonNode lentRow = mapper.readTree(get(user, "/transactions/" + lent.getId()).getBody()).get("data");
        assertThat(lentRow.get("answer").get("direction").asText()).isEqualTo("LENT");

        Transaction alone = txn(user, Transaction.Type.INCOME, 100, "vpa:friend.k");
        ResponseEntity<String> one = post(user, "/entries", "{\"txnId\":\"" + alone.getId() + "\",\"direction\":\"BORROWED\"}");
        assertThat(mapper.readTree(one.getBody()).get("data").get("lentEntryId").isNull()).isTrue();

        ResponseEntity<String> refused = post(user, "/entries", "{\"txnId\":\"" + alone.getId()
                + "\",\"direction\":\"PAID_BACK\",\"lentTxnId\":\"" + txn(user, Transaction.Type.EXPENSE, 50, "vpa:other.p").getId() + "\"}");
        assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
        assertThat(refused.getBody()).contains("TXN_018").contains("That earlier payment went to someone else.");
    }

    private ResponseEntity<String> rename(User user, String key, String name) {
        String body = "{\"personKey\":\"" + key + "\",\"displayName\":" + (name == null ? "null" : "\"" + name + "\"") + "}";
        return restTemplate.exchange("/api/v1/people/person/name", HttpMethod.PUT, new HttpEntity<>(body, bearerFor(user)), String.class);
    }

    /** People Part 8 over HTTP: a name is saved and answered with the label now in force; too long is a
     *  400 with its sentence; blank goes back to the bank's name; the person page says both names. */
    @Test
    void renameOverHttp() throws Exception {
        User user = createUser();
        Transaction lent = txn(user, Transaction.Type.EXPENSE, 700, "vpa:friend.k");
        assertThat(post(user, "/entries", "{\"txnId\":\"" + lent.getId() + "\",\"direction\":\"LENT\"}").getStatusCode())
                .isEqualTo(HttpStatus.OK);
        String bankName = mapper.readTree(get(user, "/person?key=vpa:friend.k").getBody()).get("data").get("label").asText();

        ResponseEntity<String> saved = rename(user, "vpa:friend.k", "Kiran");
        assertThat(saved.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(mapper.readTree(saved.getBody()).get("data").get("label").asText()).isEqualTo("Kiran");
        JsonNode page = mapper.readTree(get(user, "/person?key=vpa:friend.k").getBody()).get("data");
        assertThat(page.get("label").asText()).isEqualTo("Kiran");
        assertThat(page.get("bankLabel").asText()).isEqualTo(bankName);

        ResponseEntity<String> tooLong = rename(user, "vpa:friend.k", "x".repeat(61));
        assertThat(tooLong.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(tooLong.getBody()).contains("TXN_020").contains("Use up to 60 characters, all of them ones you can see.");

        ResponseEntity<String> cleared = rename(user, "vpa:friend.k", "  ");
        assertThat(mapper.readTree(cleared.getBody()).get("data").get("label").asText()).isEqualTo(bankName);
        assertThat(mapper.readTree(get(user, "/person?key=vpa:friend.k").getBody()).get("data").get("bankLabel").isNull()).isTrue();
    }

    private ResponseEntity<String> putSettings(User user, String body) {
        return restTemplate.exchange("/api/v1/people/person/settings", HttpMethod.PUT, new HttpEntity<>(body, bearerFor(user)), String.class);
    }

    /** Relationships over HTTP: an app from before tags still sends only {personKey, family} and gets
     *  Relative; the preview counts what a Cook tag would file; saving files it and Undo puts it back;
     *  a tag this build does not know is a 400. Synthetic payees only. */
    @Test
    void relationshipsOverHttp_andAnOldAppsFamilySwitchStillWorks() throws Exception {
        User user = createUser();
        txn(user, Transaction.Type.EXPENSE, 500, "vpa:cook.k");
        txn(user, Transaction.Type.INCOME, 100, "vpa:cook.k");

        ResponseEntity<String> oldApp = putSettings(user, "{\"personKey\":\"vpa:mom.k\",\"family\":true}");
        assertThat(oldApp.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(mapper.readTree(oldApp.getBody()).get("data").get("filed").asInt()).isZero();
        assertThat(mapper.readTree(get(user, "/person?key=vpa:mom.k").getBody()).get("data").get("relationship").asText())
                .isEqualTo("RELATIVE");

        JsonNode preview = mapper.readTree(get(user, "/person/relationship-preview?key=vpa:cook.k&relationship=COOK").getBody()).get("data");
        assertThat(preview.get("categoryName").asText()).isEqualTo("Household help");
        assertThat(preview.get("willFile").asInt()).isEqualTo(1);
        assertThat(preview.get("keptAsSet").asInt()).isZero();
        assertThat(get(user, "/person/relationship-preview?key=vpa:cook.k&relationship=BOSS").getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);

        JsonNode saved = mapper.readTree(putSettings(user, "{\"personKey\":\"vpa:cook.k\",\"relationship\":\"COOK\"}").getBody()).get("data");
        assertThat(saved.get("filed").asInt()).isEqualTo(1);
        String undoId = saved.get("undoId").asText();
        assertThat(mapper.readTree(get(user, "/person?key=vpa:cook.k").getBody()).get("data").get("relationship").asText())
                .isEqualTo("COOK");

        // The tag the save set is required: without it a stale Undo could not be told apart.
        assertThat(post(user, "/person/relationship-undo",
                "{\"personKey\":\"vpa:cook.k\",\"undoId\":\"" + undoId + "\"}").getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        ResponseEntity<String> undone = post(user, "/person/relationship-undo",
                "{\"personKey\":\"vpa:cook.k\",\"undoId\":\"" + undoId + "\",\"relationship\":\"COOK\",\"previousRelationship\":null}");
        assertThat(undone.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(mapper.readTree(undone.getBody()).get("data").get("restored").asInt()).isEqualTo(1);
        assertThat(mapper.readTree(get(user, "/person?key=vpa:cook.k").getBody()).get("data").get("relationship").isNull())
                .isTrue();
    }

    /** Part 8 in the Transactions list: a renamed person's payments carry the name (personName), other
     *  payments carry none, and an edit's reply keeps it so the row does not flip back to the bank's name. */
    @Test
    void renamedPersonNamesTheirPaymentsInTheTransactionsList() throws Exception {
        User user = createUser();
        Transaction theirs = txn(user, Transaction.Type.EXPENSE, 700, "vpa:friend.k");
        Transaction other = txn(user, Transaction.Type.EXPENSE, 90, "vpa:shop.z");
        assertThat(rename(user, "vpa:friend.k", "Kiran").getStatusCode()).isEqualTo(HttpStatus.OK);

        JsonNode content = mapper.readTree(restTemplate.exchange("/api/v1/transactions?size=50", HttpMethod.GET,
                new HttpEntity<>(bearerFor(user)), String.class).getBody()).get("data").get("content");
        java.util.Map<String, JsonNode> byId = new java.util.HashMap<>();
        content.forEach(n -> byId.put(n.get("id").asText(), n));
        assertThat(byId.get(theirs.getId().toString()).get("personName").asText()).isEqualTo("Kiran");
        assertThat(byId.get(other.getId().toString()).get("personName").isNull()).isTrue();

        ResponseEntity<String> edited = restTemplate.exchange("/api/v1/transactions/" + theirs.getId() + "/category",
                HttpMethod.PATCH, new HttpEntity<>("{\"category\":\"Gifts & Donations\",\"applyTo\":\"ONLY_THIS\"}",
                        bearerFor(user)), String.class);
        assertThat(edited.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(mapper.readTree(edited.getBody()).get("data").get("personName").asText()).isEqualTo("Kiran");
    }

    private JsonNode listed(User user, String query) throws Exception {
        return mapper.readTree(restTemplate.exchange("/api/v1/transactions" + query, HttpMethod.GET,
                new HttpEntity<>(bearerFor(user)), String.class).getBody()).get("data");
    }

    /** The name is on the row, so searching for it finds the row: only their payments, only for this user. */
    @Test
    void searchFindsARenamedPersonByTheGivenName() throws Exception {
        User user = createUser();
        User other = createUser();
        Transaction theirs = txn(user, Transaction.Type.EXPENSE, 700, "vpa:friend.k");
        txn(user, Transaction.Type.EXPENSE, 90, "vpa:shop.z");
        txn(other, Transaction.Type.EXPENSE, 55, "vpa:friend.k");
        rename(user, "vpa:friend.k", "Kiran 100%");

        assertThat(listed(user, "?keyword=kiran&size=50").get("content").findValuesAsText("id"))
                .containsExactly(theirs.getId().toString());
        assertThat(listed(other, "?keyword=kiran&size=50").get("content")).isEmpty();
        rename(user, "vpa:friend.k", null);
        assertThat(listed(user, "?keyword=kiran&size=50").get("content")).isEmpty();
    }

    @Test
    void theReviewListNamesARenamedPersonToo() throws Exception {
        User user = createUser();
        Transaction t = txn(user, Transaction.Type.EXPENSE, 700, "vpa:friend.k");
        t.setNeedsCategoryReview(true);
        transactionRepository.save(t);
        rename(user, "vpa:friend.k", "Kiran");
        JsonNode rows = listed(user, "/needs-review");
        assertThat(rows.findValuesAsText("id")).contains(t.getId().toString());
        assertThat(rows.findValuesAsText("personName")).contains("Kiran");
    }

    @Test
    void aWeakKeyRefusalSaysWhyInPlainWords() throws Exception {
        User user = createUser();
        Transaction credit = txn(user, Transaction.Type.INCOME, 1000, "cut:abc");
        JsonNode body = mapper.readTree(post(user, "/entries",
                "{\"txnId\":\"" + credit.getId() + "\",\"direction\":\"PAID_BACK\"}").getBody());
        assertThat(body.toString()).contains("TXN_007")
                .contains("Your bank didn't show who this was clearly enough, so Fynora can't keep track of money with them.");
    }

    @Test
    void suggestionsSayWhetherTheirPersonCanBeTracked() throws Exception {
        User user = createUser();
        Transaction credit = txn(user, Transaction.Type.INCOME, 800, "vpa:friend.k");
        credit.setCounterpartyType(com.finora.util.CounterpartyType.PERSON);
        credit.setTxnDate(LocalDate.now().minusDays(1));
        credit.setDescription("UPI/vpa:friend.k/dinner share");
        transactionRepository.save(credit);
        assertThat(suggestions(user).get("items").get(0).get("trackable").asBoolean()).isTrue();
    }

    @Test
    void linkableOverHttpListsIdsWithWhatIsLeft() throws Exception {
        User user = createUser();
        Transaction bill = txn(user, Transaction.Type.EXPENSE, 3000, "vpa:owner.b");
        Transaction other = txn(createUser(), Transaction.Type.EXPENSE, 3000, "vpa:owner.b");
        ResponseEntity<String> response = get(user, "/linkable?ids=" + bill.getId() + "," + other.getId());
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode data = mapper.readTree(response.getBody()).get("data");
        assertThat(data).hasSize(1);
        assertThat(data.get(0).get("id").asText()).isEqualTo(bill.getId().toString());
        assertThat(data.get(0).get("remaining").decimalValue()).isEqualByComparingTo("3000");
    }

    private JsonNode suggestions(User user) throws Exception {
        ResponseEntity<String> response = restTemplate.exchange("/api/v1/people/suggestions", HttpMethod.GET,
                new HttpEntity<>(bearerFor(user)), String.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(response.getBody()).get("data");
    }

    private ResponseEntity<String> get(User user, String path) {
        return restTemplate.exchange("/api/v1/people" + path, HttpMethod.GET, new HttpEntity<>(bearerFor(user)), String.class);
    }

    /** A transaction's details open its person's page: the key is given only for one that names a person. */
    @Test
    void aTransactionNamesItsPerson() throws Exception {
        User user = createUser();
        Transaction lent = txn(user, Transaction.Type.EXPENSE, 2000, "vpa:friend.k");
        ResponseEntity<String> response = get(user, "/of-transaction/" + lent.getId());
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode data = mapper.readTree(response.getBody()).get("data");
        assertThat(data.get("personKey").asText()).isEqualTo("vpa:friend.k");
        assertThat(data.get("label").asText()).isNotBlank();
    }

    /** People Part 10, over HTTP: the person page carries what is still open, for the summary to share. */
    @Test
    void aPersonsPageCarriesWhatIsStillOpen() throws Exception {
        User user = createUser();
        Transaction lent = txn(user, Transaction.Type.EXPENSE, 2000, "vpa:friend.k");
        post(user, "/entries", "{\"txnId\":\"" + lent.getId() + "\",\"direction\":\"LENT\"}");

        JsonNode open = mapper.readTree(get(user, "/person?key=vpa:friend.k").getBody()).get("data").get("openItems");
        assertThat(open).hasSize(1);
        assertThat(open.get(0).get("left").decimalValue()).isEqualByComparingTo("2000");
        assertThat(open.get(0).get("original").decimalValue()).isEqualByComparingTo("2000");
        assertThat(open.get(0).get("kind").asText()).isEqualTo("LENT");
        assertThat(open.get(0).get("note").isNull()).isTrue();
        assertThat(open.get(0).get("date").asText()).isNotBlank();
    }

    /** People Part 9, over HTTP: the person page's own answer opens the list of everything with them. */
    @Test
    void aPersonsPageOpensEveryPaymentWithThem() throws Exception {
        User user = createUser();
        Transaction sent = txn(user, Transaction.Type.EXPENSE, 2000, "vpa:friend.k");
        Transaction received = txn(user, Transaction.Type.INCOME, 500, "vpa:friend.k");
        txn(user, Transaction.Type.EXPENSE, 900, "vpa:other.k");

        String from = mapper.readTree(get(user, "/person?key=vpa:friend.k").getBody()).get("data").get("paymentTxnId").asText();
        ResponseEntity<String> list = restTemplate.exchange("/api/v1/transactions?personOf=" + from, HttpMethod.GET,
                new HttpEntity<>(bearerFor(user)), String.class);

        assertThat(list.getStatusCode()).isEqualTo(HttpStatus.OK);
        java.util.List<String> ids = new java.util.ArrayList<>();
        mapper.readTree(list.getBody()).get("data").get("content").forEach(t -> ids.add(t.get("id").asText()));
        assertThat(ids).containsExactlyInAnyOrder(sent.getId().toString(), received.getId().toString());
    }

    @Test
    void aWeakKeyNamesNoPersonAndAnotherUsersTransactionIs404() {
        User user = createUser();
        Transaction weak = txn(user, Transaction.Type.INCOME, 500, "cut:abc");
        assertThat(get(user, "/of-transaction/" + weak.getId()).getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
        Transaction theirs = txn(createUser(), Transaction.Type.EXPENSE, 2000, "vpa:friend.k");
        assertThat(get(user, "/of-transaction/" + theirs.getId()).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
    }

    /** The UPI id goes into a request the user shares: only name@bank is kept. */
    @Test
    void onlyAUpiIdIsSaved() throws Exception {
        User user = createUser();
        HttpEntity<String> bad = new HttpEntity<>("{\"ownUpiId\":\"user@bank&am=1\"}", bearerFor(user));
        assertThat(restTemplate.exchange("/api/v1/people/preferences", HttpMethod.PUT, bad, String.class).getStatusCode())
                .isEqualTo(HttpStatus.BAD_REQUEST);
        HttpEntity<String> good = new HttpEntity<>("{\"ownUpiId\":\"user.sample@okbank\"}", bearerFor(user));
        assertThat(restTemplate.exchange("/api/v1/people/preferences", HttpMethod.PUT, good, String.class).getStatusCode())
                .isEqualTo(HttpStatus.OK);
        JsonNode saved = mapper.readTree(get(user, "/preferences").getBody()).get("data");
        assertThat(saved.get("ownUpiId").asText()).isEqualTo("user.sample@okbank");
        HttpEntity<String> cleared = new HttpEntity<>("{\"ownUpiId\":null}", bearerFor(user));
        assertThat(restTemplate.exchange("/api/v1/people/preferences", HttpMethod.PUT, cleared, String.class).getStatusCode())
                .isEqualTo(HttpStatus.OK);
    }

    /** People Part 15: someone with no upload hears nothing; the card's "Got it" kind is accepted. */
    @Test
    void uploadNewsIsEmptyWithNoUploadAndItsGotItIsAccepted() throws Exception {
        User user = createUser();
        ResponseEntity<String> news = restTemplate.exchange("/api/v1/people/upload-news", HttpMethod.GET,
                new HttpEntity<>(bearerFor(user)), String.class);
        assertThat(news.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode data = mapper.readTree(news.getBody()).get("data");
        assertThat(data == null || data.isNull()).isTrue();
        HttpEntity<String> ack = new HttpEntity<>("{\"kind\":\"UPLOAD_NEWS\",\"itemKey\":\"" + UUID.randomUUID() + "\"}", bearerFor(user));
        assertThat(restTemplate.exchange("/api/v1/insights/acknowledgements", HttpMethod.POST, ack, String.class).getStatusCode())
                .isEqualTo(HttpStatus.OK);
    }

    @Test
    void uploadNewsNeedsSignIn() {
        ResponseEntity<String> response = restTemplate.exchange("/api/v1/people/upload-news", HttpMethod.GET,
                new HttpEntity<>(new HttpHeaders()), String.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void unauthenticatedIs401() {
        HttpHeaders headers = new HttpHeaders();
        ResponseEntity<String> response = restTemplate.exchange("/api/v1/people", HttpMethod.GET, new HttpEntity<>(headers), String.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    // People Part 17 PR 2: a tapped reminder asks which person it is about.

    private UUID pushFor(User user, String type, String personKey) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO notifications (id, user_id, notification_key, type, category, channel, priority, title,"
                + " message, params, next_attempt_at, created_at) VALUES (?, ?, ?, ?, 'PEOPLE', 'PUSH', 'NORMAL', 't', 'm',"
                + " CAST(? AS jsonb), now(), now())", id, user.getId(), "K_" + id + ":PUSH", type,
                "{\"personKey\":\"" + personKey + "\"}");
        return id;
    }

    @Test
    void theOwnerOfAReminderGetsItsPerson() throws Exception {
        User user = createUser();
        UUID id = pushFor(user, "PEOPLE_DUE_PASSED", "vpa:asha.verma.test");

        ResponseEntity<String> response = get(user, "/push-target/" + id);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(mapper.readTree(response.getBody()).get("data").get("personKey").asText()).isEqualTo("vpa:asha.verma.test");
    }

    @Test
    void someoneElsesReminderAnUploadPushAndAnUnknownIdAreAllTheSame404() {
        User user = createUser();
        UUID theirs = pushFor(createUser(), "PEOPLE_OWED_A_WHILE", "vpa:ravi.menon.test");
        UUID upload = pushFor(user, "PEOPLE_UPLOAD_NEWS", "vpa:ravi.menon.test");

        ResponseEntity<String> a = get(user, "/push-target/" + theirs);
        ResponseEntity<String> b = get(user, "/push-target/" + upload);
        ResponseEntity<String> c = get(user, "/push-target/" + UUID.randomUUID());

        assertThat(a.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(b.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(c.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(a.getBody()).doesNotContain("ravi");
        assertThat(errorCode(a)).isEqualTo(errorCode(c));
        assertThat(errorCode(b)).isEqualTo(errorCode(c));
    }

    @Test
    void aPushTargetNeedsSigningIn() {
        ResponseEntity<String> response = restTemplate.getForEntity("/api/v1/people/push-target/" + UUID.randomUUID(), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    private String errorCode(ResponseEntity<String> r) {
        try {
            return mapper.readTree(r.getBody()).at("/error/code").asText() + mapper.readTree(r.getBody()).at("/code").asText();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
