package com.finora.notes;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.config.CacheConfig;
import com.finora.entity.User;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.cache.CacheManager;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;

/** Quick notes through the real server and real Postgres: what a phone sends and what it gets back. */
class QuickNoteIT extends AbstractIntegrationTest {

    private static final String NOTES = "/api/v1/notes";

    @Autowired private TestRestTemplate rest;
    @Autowired private UserRepository userRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private CacheManager caches;
    private final ObjectMapper mapper = new ObjectMapper();
    private final List<UUID> madeUsers = new ArrayList<>();
    private final String today = LocalDate.now(ZoneOffset.UTC).toString();

    @AfterEach
    void cleanUp() {
        quickNotes(true);
        for (UUID id : madeUsers) jdbc.update("DELETE FROM quick_notes WHERE user_id = ?", id);
        madeUsers.clear();
    }

    private void quickNotes(boolean on) {
        jdbc.update("UPDATE feature_flags SET enabled = ? WHERE key = 'QUICK_NOTES'", on);
        caches.getCache(CacheConfig.FEATURE_FLAGS_CACHE).evict("QUICK_NOTES");
    }

    private User customer() {
        User user = new User();
        user.setEmail("quick-note-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant");
        user.setFullName("Quick Note IT Customer");
        user.setAccountScope(User.SCOPE_USER);
        user.setPhoneVerified(true);
        user = userRepository.save(user);
        madeUsers.add(user.getId());
        return user;
    }

    private ResponseEntity<String> call(User user, HttpMethod method, String path, String json) {
        HttpHeaders headers = new HttpHeaders();
        if (user != null) headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return rest.exchange(path, method, new HttpEntity<>(json, headers), String.class);
    }

    private JsonNode data(ResponseEntity<String> response) throws Exception {
        assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(response.getBody()).get("data");
    }

    private String note(String amount, String words, String paidWith, String key) {
        return "{\"amount\":" + amount + ",\"words\":\"" + words + "\",\"paidWith\":\"" + paidWith
                + "\",\"noteDate\":\"" + today + "\",\"idempotencyKey\":\"" + key + "\"}";
    }

    private JsonNode save(User user, String amount, String words, String paidWith, String key) throws Exception {
        return data(call(user, HttpMethod.POST, NOTES, note(amount, words, paidWith, key)));
    }

    private JsonNode list(User user) throws Exception {
        return data(call(user, HttpMethod.GET, NOTES, null));
    }

    private int rowCount(User user) {
        return jdbc.queryForObject("SELECT count(*) FROM quick_notes WHERE user_id = ?", Integer.class, user.getId());
    }

    private void refused(ResponseEntity<String> response, int status, String message) {
        assertThat(response.getStatusCode().value()).as(response.getBody()).isEqualTo(status);
        assertThat(response.getBody()).contains(message);
    }

    @Test
    void savedNoteComesBackInTheListWithTotalAndCount() throws Exception {
        User user = customer();

        JsonNode saved = save(user, "250.00", "chai", "BANK", "k1");

        assertThat(saved.get("amount").decimalValue()).isEqualByComparingTo("250.00");
        assertThat(saved.get("words").asText()).isEqualTo("chai");
        assertThat(saved.get("paidWith").asText()).isEqualTo("BANK");
        assertThat(saved.get("noteDate").asText()).isEqualTo(today);
        assertThat(saved.get("createdAt").asText()).isNotBlank();
        assertThat(saved.get("removed").isBoolean()).isTrue();
        assertThat(saved.get("removed").asBoolean()).isFalse();
        JsonNode page = list(user);
        assertThat(page.get("notes")).hasSize(1);
        assertThat(page.get("notes").get(0).get("id").asText()).isEqualTo(saved.get("id").asText());
        assertThat(page.get("notes").get(0).get("words").asText()).isEqualTo("chai");
        assertThat(page.get("notes").get(0).get("removed").asBoolean()).isFalse();
        assertThat(page.get("total").decimalValue()).isEqualByComparingTo("250.00");
        assertThat(page.get("count").asInt()).isEqualTo(1);
    }

    @Test
    void someoneWithNoNotesGetsAnEmptyListAndAZeroTotal() throws Exception {
        JsonNode page = list(customer());

        assertThat(page.get("notes")).isEmpty();
        assertThat(page.get("total").decimalValue()).isEqualByComparingTo("0");
        assertThat(page.get("count").asInt()).isZero();
    }

    @Test
    void theTotalAddsBankAndCashNotes() throws Exception {
        User user = customer();
        save(user, "250", "chai", "BANK", "k1");
        save(user, "80.5", "auto", "CASH", "k2");

        JsonNode page = list(user);

        assertThat(page.get("total").decimalValue()).isEqualByComparingTo("330.50");
        assertThat(page.get("count").asInt()).isEqualTo(2);
    }

    @Test
    void repeatedKeyReturnsTheSameNote() throws Exception {
        User user = customer();

        JsonNode first = save(user, "250.00", "chai", "BANK", "k1");
        JsonNode second = save(user, "250.00", "chai", "BANK", "k1");

        assertThat(second.get("id").asText()).isEqualTo(first.get("id").asText());
        assertThat(list(user).get("count").asInt()).isEqualTo(1);
        assertThat(rowCount(user)).isEqualTo(1);
    }

    /** A double tap, or Return and the button together: both requests are in flight before either has saved. */
    @Test
    void twoSavesAtOnceMakeOneNote() throws Exception {
        User user = customer();
        int count = 6;
        ExecutorService pool = Executors.newFixedThreadPool(count);
        Set<String> ids = new HashSet<>();
        try {
            CyclicBarrier start = new CyclicBarrier(count);
            List<Callable<ResponseEntity<String>>> calls = new ArrayList<>();
            for (int i = 0; i < count; i++) {
                calls.add(() -> {
                    start.await();
                    return call(user, HttpMethod.POST, NOTES, note("250.00", "chai", "BANK", "same-tap"));
                });
            }
            for (Future<ResponseEntity<String>> done : pool.invokeAll(calls)) ids.add(data(done.get()).get("id").asText());
        } finally {
            pool.shutdown();
        }

        assertThat(ids).hasSize(1);
        assertThat(rowCount(user)).isEqualTo(1);
        assertThat(list(user).get("total").decimalValue()).isEqualByComparingTo("250.00");
    }

    /**
     * Undo, then the first save's retry finally arrives. The note stays removed, and the answer says so, so the
     * phone does not show "saved" for a note that is not in the list.
     */
    @Test
    void repeatAfterRemoveDoesNotBringItBack() throws Exception {
        User user = customer();
        JsonNode saved = save(user, "250.00", "chai", "BANK", "k1");
        data(call(user, HttpMethod.DELETE, NOTES + "/" + saved.get("id").asText(), null));

        JsonNode repeat = save(user, "250.00", "chai", "BANK", "k1");

        assertThat(repeat.get("id").asText()).isEqualTo(saved.get("id").asText());
        assertThat(repeat.get("removed").asBoolean()).isTrue();
        assertThat(repeat.get("words").asText()).isEmpty();
        assertThat(list(user).get("count").asInt()).isZero();
        assertThat(list(user).get("total").decimalValue()).isEqualByComparingTo("0");
        assertThat(rowCount(user)).isEqualTo(1);
    }

    @Test
    void changedNoteShowsItsNewAmountWordsDateAndKind() throws Exception {
        User user = customer();
        String id = save(user, "250.00", "chai", "BANK", "k1").get("id").asText();
        String yesterday = LocalDate.now(ZoneOffset.UTC).minusDays(1).toString();

        JsonNode changed = data(call(user, HttpMethod.PUT, NOTES + "/" + id,
                "{\"amount\":300.5,\"words\":\"chai and bun\",\"paidWith\":\"CASH\",\"noteDate\":\"" + yesterday + "\"}"));

        assertThat(changed.get("id").asText()).isEqualTo(id);
        JsonNode listed = list(user).get("notes").get(0);
        assertThat(listed.get("amount").decimalValue()).isEqualByComparingTo("300.50");
        assertThat(listed.get("words").asText()).isEqualTo("chai and bun");
        assertThat(listed.get("paidWith").asText()).isEqualTo("CASH");
        assertThat(listed.get("noteDate").asText()).isEqualTo(yesterday);
        assertThat(list(user).get("total").decimalValue()).isEqualByComparingTo("300.50");
    }

    @Test
    void removedNoteLeavesTheListAndTheTotal() throws Exception {
        User user = customer();
        save(user, "250.00", "chai", "BANK", "k1");
        String gone = save(user, "80.00", "auto", "CASH", "k2").get("id").asText();

        data(call(user, HttpMethod.DELETE, NOTES + "/" + gone, null));

        JsonNode page = list(user);
        assertThat(page.get("notes")).hasSize(1);
        assertThat(page.get("notes").get(0).get("words").asText()).isEqualTo("chai");
        assertThat(page.get("total").decimalValue()).isEqualByComparingTo("250.00");
        assertThat(jdbc.queryForObject("SELECT words FROM quick_notes WHERE id = ?::uuid", String.class, gone)).isEmpty();
        refused(call(user, HttpMethod.PUT, NOTES + "/" + gone, note("1", "back", "BANK", "k9")), 404, "Note not found.");
    }

    /** Undo pressed twice, or pressed again because the first answer never arrived: the second one is not an error. */
    @Test
    void removingTheSameNoteAgainIsNotAnError() throws Exception {
        User user = customer();
        String id = save(user, "250.00", "chai", "BANK", "k1").get("id").asText();

        data(call(user, HttpMethod.DELETE, NOTES + "/" + id, null));
        data(call(user, HttpMethod.DELETE, NOTES + "/" + id, null));

        assertThat(list(user).get("count").asInt()).isZero();
        assertThat(rowCount(user)).isEqualTo(1);
        refused(call(user, HttpMethod.DELETE, NOTES + "/" + UUID.randomUUID(), null), 404, "Note not found.");
    }

    /** The date limit is for a date the person is choosing now. A note that has grown old keeps the date it has. */
    @Test
    void aNoteFromOverAYearAgoCanStillBeChanged() throws Exception {
        User user = customer();
        UUID id = UUID.randomUUID();
        String old = LocalDate.now(ZoneOffset.UTC).minusDays(400).toString();
        String older = LocalDate.now(ZoneOffset.UTC).minusDays(401).toString();
        jdbc.update("INSERT INTO quick_notes (id, user_id, amount, words, paid_with, note_date) "
                + "VALUES (?, ?, 250.00, 'rent', 'BANK', ?::date)", id, user.getId(), old);

        JsonNode changed = data(call(user, HttpMethod.PUT, NOTES + "/" + id,
                "{\"amount\":260,\"words\":\"rent and water\",\"paidWith\":\"CASH\",\"noteDate\":\"" + old + "\"}"));

        assertThat(changed.get("words").asText()).isEqualTo("rent and water");
        assertThat(changed.get("amount").decimalValue()).isEqualByComparingTo("260.00");
        assertThat(changed.get("noteDate").asText()).isEqualTo(old);
        refused(call(user, HttpMethod.PUT, NOTES + "/" + id,
                "{\"amount\":260,\"words\":\"x\",\"paidWith\":\"CASH\",\"noteDate\":\"" + older + "\"}"), 400,
                "Choose a date within the last year.");
        assertThat(data(call(user, HttpMethod.PUT, NOTES + "/" + id, note("260", "x", "CASH", "k"))).get("noteDate").asText())
                .isEqualTo(today);
    }

    /** Bodies no phone sends, but a broken client could. None may be a server error, and none may save a wrong note. */
    @Test
    void oddBodiesAreRefusedCleanly() {
        User user = customer();
        String rest = ",\"words\":\"x\",\"noteDate\":\"" + today + "\"";

        assertThat(call(user, HttpMethod.POST, NOTES, "{\"amount\":10,\"paidWith\":\"BANK\"" + rest
                + ",\"idempotencyKey\":\"a\\u0000b\"}").getStatusCode().value()).as("a key with U+0000").isEqualTo(400);
        assertThat(call(user, HttpMethod.POST, NOTES, "{\"amount\":10,\"paidWith\":1" + rest + "}")
                .getStatusCode().value()).as("bank or cash given as a number").isEqualTo(400);
        assertThat(call(user, HttpMethod.POST, NOTES, "{\"amount\":10,\"paidWith\":\"cash\"" + rest + "}")
                .getStatusCode().value()).as("bank or cash in small letters").isEqualTo(400);
        assertThat(call(user, HttpMethod.POST, NOTES, "{\"amount\":true,\"paidWith\":\"BANK\"" + rest + "}")
                .getStatusCode().value()).as("an amount that is not a number").isEqualTo(400);
        assertThat(call(user, HttpMethod.POST, NOTES, "{\"amount\":1e400,\"paidWith\":\"BANK\"" + rest + "}")
                .getStatusCode().value()).as("an absurdly large amount").isEqualTo(400);
        assertThat(call(user, HttpMethod.POST, NOTES, "[]").getStatusCode().value()).as("a list").isEqualTo(400);
        assertThat(rowCount(user)).isZero();
    }

    @Test
    void refusesWhatItShould() {
        User user = customer();

        refused(call(user, HttpMethod.POST, NOTES, note("0", "chai", "BANK", "a")), 400,
                "Enter an amount between ₹0.01 and ₹9,99,99,999.99.");
        refused(call(user, HttpMethod.POST, NOTES, note("100000000", "chai", "BANK", "b")), 400, "Enter an amount");
        refused(call(user, HttpMethod.POST, NOTES, note("1.234", "chai", "BANK", "c")), 400, "Enter an amount");
        refused(call(user, HttpMethod.POST, NOTES, note("10", "x".repeat(141), "BANK", "d")), 400,
                "Keep the words to 140 characters.");
        refused(call(user, HttpMethod.POST, NOTES, "{\"amount\":10,\"words\":\"x\",\"noteDate\":\"" + today + "\"}"), 400,
                "Choose bank or card, or cash.");
        refused(call(user, HttpMethod.POST, NOTES, "{\"amount\":10,\"words\":\"x\",\"paidWith\":\"BANK\"}"), 400,
                "Choose a date within the last year.");
        assertThat(call(user, HttpMethod.POST, NOTES, note("10", "x", "UPI", "e")).getStatusCode().value()).isEqualTo(400);
        assertThat(call(user, HttpMethod.POST, NOTES, "{\"amount\":\"ten\",\"paidWith\":\"BANK\",\"noteDate\":\"" + today + "\"}")
                .getStatusCode().value()).isEqualTo(400);
        assertThat(call(user, HttpMethod.POST, NOTES, "{\"amount\":10,\"paidWith\":\"BANK\",\"noteDate\":\"31-12-2026\"}")
                .getStatusCode().value()).isEqualTo(400);
        assertThat(call(user, HttpMethod.PUT, NOTES + "/not-a-uuid", note("10", "x", "BANK", "f")).getStatusCode().value())
                .isEqualTo(400);
        assertThat(rowCount(user)).isZero();
    }

    /** The largest amount fits the column, and words with a quote, an emoji and Hindi come back as typed. */
    @Test
    void keepsTheLargestAmountAndWordsInAnyScript() throws Exception {
        User user = customer();

        JsonNode saved = data(call(user, HttpMethod.POST, NOTES, "{\"amount\":99999999.99,\"words\":\"चाय \\\"tapri\\\" \\ud83d\\ude00\","
                + "\"paidWith\":\"CASH\",\"noteDate\":\"" + today + "\"}"));

        assertThat(saved.get("amount").decimalValue()).isEqualByComparingTo("99999999.99");
        assertThat(list(user).get("notes").get(0).get("words").asText()).isEqualTo("चाय \"tapri\" \uD83D\uDE00");
    }

    @Test
    void aSaveWithNoKeyIsANewNoteEachTime() throws Exception {
        User user = customer();
        String body = "{\"amount\":10,\"words\":\"x\",\"paidWith\":\"BANK\",\"noteDate\":\"" + today + "\"}";

        data(call(user, HttpMethod.POST, NOTES, body));
        data(call(user, HttpMethod.POST, NOTES, body));

        assertThat(list(user).get("count").asInt()).isEqualTo(2);
    }

    @Test
    void aSignedOutRequestIsRefused() {
        User user = customer();
        String id = UUID.randomUUID().toString();

        assertThat(call(null, HttpMethod.GET, NOTES, null).getStatusCode().value()).isEqualTo(401);
        assertThat(call(null, HttpMethod.POST, NOTES, note("10", "x", "BANK", "k")).getStatusCode().value()).isEqualTo(401);
        assertThat(call(null, HttpMethod.PUT, NOTES + "/" + id, note("10", "x", "BANK", "k")).getStatusCode().value()).isEqualTo(401);
        assertThat(call(null, HttpMethod.DELETE, NOTES + "/" + id, null).getStatusCode().value()).isEqualTo(401);
        assertThat(rowCount(user)).isZero();
    }

    @Test
    void switchOffAnswers404AndKeepsTheRows() throws Exception {
        User user = customer();
        String id = save(user, "250.00", "chai", "BANK", "k1").get("id").asText();

        quickNotes(false);

        String message = "Quick notes are not available.";
        refused(call(user, HttpMethod.GET, NOTES, null), 404, message);
        refused(call(user, HttpMethod.POST, NOTES, note("10", "x", "BANK", "k2")), 404, message);
        refused(call(user, HttpMethod.PUT, NOTES + "/" + id, note("10", "x", "BANK", "k3")), 404, message);
        refused(call(user, HttpMethod.DELETE, NOTES + "/" + id, null), 404, message);
        assertThat(jdbc.queryForObject("SELECT words FROM quick_notes WHERE id = ?::uuid", String.class, id)).isEqualTo("chai");

        quickNotes(true);
        assertThat(list(user).get("count").asInt()).isEqualTo(1);
    }

    @Test
    void theMigrationLeavesTheSwitchOn() {
        assertThat(jdbc.queryForObject("SELECT enabled FROM feature_flags WHERE key = 'QUICK_NOTES'", Boolean.class)).isTrue();
    }
}
