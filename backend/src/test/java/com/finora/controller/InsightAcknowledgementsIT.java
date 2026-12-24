package com.finora.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.repository.InsightAcknowledgementRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * "Got it" on an Insights row: the app hides that row for good, on every device, so the choice is
 * stored on the server. Design: docs/superpowers/specs/2026-10-16-mobile-insights-redesign-design.md.
 */
class InsightAcknowledgementsIT extends AbstractIntegrationTest {

    private static final String PATH = "/api/v1/insights/acknowledgements";

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private InsightAcknowledgementRepository acknowledgements;
    private final ObjectMapper mapper = new ObjectMapper();

    private User createUser() {
        User user = new User();
        user.setEmail("insight-ack-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Insight Ack IT User");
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

    private ResponseEntity<String> post(User user, String kind, String itemKey) {
        String body = "{\"kind\":" + (kind == null ? "null" : "\"" + kind + "\"")
                + ",\"itemKey\":" + (itemKey == null ? "null" : "\"" + itemKey + "\"") + "}";
        return restTemplate.exchange(PATH, HttpMethod.POST, new HttpEntity<>(body, bearerFor(user)), String.class);
    }

    private JsonNode list(User user) throws Exception {
        ResponseEntity<String> response = restTemplate.exchange(PATH, HttpMethod.GET, new HttpEntity<>(bearerFor(user)), String.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(response.getBody()).get("data");
    }

    @Test
    void postThenGet_returnsTheKey() throws Exception {
        User user = createUser();

        assertThat(post(user, "CATEGORY_HIGH", "Food|2026-09").getStatusCode()).isEqualTo(HttpStatus.OK);

        JsonNode data = list(user);
        assertThat(data).hasSize(1);
        assertThat(data.get(0).get("kind").asText()).isEqualTo("CATEGORY_HIGH");
        assertThat(data.get(0).get("itemKey").asText()).isEqualTo("Food|2026-09");
    }

    @Test
    void postTwice_isIdempotent() throws Exception {
        User user = createUser();

        assertThat(post(user, "CARD_STATEMENT_MISSING", "2026-09").getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(post(user, "CARD_STATEMENT_MISSING", "2026-09").getStatusCode()).isEqualTo(HttpStatus.OK);

        assertThat(list(user)).hasSize(1);
        assertThat(acknowledgements.findByUserId(user.getId())).hasSize(1);
    }

    @Test
    void getReturnsOnlyOwnKeys() throws Exception {
        User owner = createUser();
        User someoneElse = createUser();
        post(owner, "AMOUNT_CHANGED", "sample merchant|2026-09-12");

        assertThat(list(someoneElse)).isEmpty();
    }

    /** Shared payments and loans (V281): each suggestion kind can be marked "Got it". */
    @Test
    void acceptsPeopleKinds() {
        User user = createUser();
        for (String kind : java.util.List.of("SHARE_CHECK", "LENT_CHECK", "PAYBACK_CHECK", "SETTLE", "EVERY_MONTH", "ALWAYS_PERSON", "LEFTOVER_CHECK")) {
            assertThat(post(user, kind, "k-" + kind).getStatusCode()).as(kind).isEqualTo(HttpStatus.OK);
        }
    }

    @Test
    void unknownKind_is400() {
        assertThat(post(createUser(), "SOMETHING_ELSE", "x").getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void blankOrMissingKey_is400() {
        User user = createUser();
        assertThat(post(user, "CATEGORY_HIGH", "  ").getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(post(user, "CATEGORY_HIGH", null).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(post(user, null, "Food|2026-09").getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void tooLongKey_is400() {
        assertThat(post(createUser(), "CATEGORY_HIGH", "x".repeat(301)).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void unauthenticated_is401() {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        ResponseEntity<String> response = restTemplate.exchange(PATH, HttpMethod.GET, new HttpEntity<>(headers), String.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    // ---- undo, and "Check later" (V388)

    private static final String SAVED = "/api/v1/insights/saved";

    private HttpStatusCode send(HttpMethod method, String path, User user, String kind, String itemKey) {
        String body = "{\"kind\":\"" + kind + "\",\"itemKey\":\"" + itemKey + "\"}";
        return restTemplate.exchange(path, method, new HttpEntity<>(body, bearerFor(user)), String.class).getStatusCode();
    }

    @Autowired private com.finora.service.InsightAcknowledgementService service;

    @Test
    void undo_removesTheRow_andIsRepeatable() throws Exception {
        User user = createUser();
        User other = createUser();
        for (User u : new User[] {user, other}) post(u, "EQUAL_PAYMENTS", "sample gym|2026-11-09|1299");

        assertThat(send(HttpMethod.DELETE, PATH, user, "EQUAL_PAYMENTS", "sample gym|2026-11-09|1299")).isEqualTo(HttpStatus.OK);
        assertThat(send(HttpMethod.DELETE, PATH, user, "EQUAL_PAYMENTS", "sample gym|2026-11-09|1299")).isEqualTo(HttpStatus.OK);

        assertThat(list(user)).isEmpty();
        assertThat(list(other)).hasSize(1);
    }

    @Test
    void theNewFindingKindsCanBeMarkedDone() {
        User user = createUser();
        for (String kind : new String[] {"EQUAL_PAYMENTS", "BANK_CHARGE", "PRICE_CHANGE"}) {
            assertThat(post(user, kind, "a|b").getStatusCode()).isEqualTo(HttpStatus.OK);
        }
        assertThat(acknowledgements.findByUserId(user.getId())).hasSize(3);
    }

    @Test
    void checkLater_isStoredOnce_removedOnRequest_andIsEachUsersOwn() {
        User user = createUser();
        User other = createUser();
        for (int i = 0; i < 2; i++) {
            assertThat(send(HttpMethod.PUT, SAVED, user, "PRICE_CHANGE", "streambox|2026-11-05|649")).isEqualTo(HttpStatus.OK);
        }
        assertThat(service.savedKeys(user.getId())).containsExactly("PRICE_CHANGE|streambox|2026-11-05|649");
        assertThat(service.savedKeys(other.getId())).isEmpty();

        assertThat(send(HttpMethod.DELETE, SAVED, other, "PRICE_CHANGE", "streambox|2026-11-05|649")).isEqualTo(HttpStatus.OK);
        assertThat(service.savedKeys(user.getId())).hasSize(1);
        for (int i = 0; i < 2; i++) {
            assertThat(send(HttpMethod.DELETE, SAVED, user, "PRICE_CHANGE", "streambox|2026-11-05|649")).isEqualTo(HttpStatus.OK);
        }
        assertThat(service.savedKeys(user.getId())).isEmpty();
    }

    /** Installed apps hide every row in the "Got it" list, so a saved row must never be in it. */
    @Test
    void checkLater_neverEntersTheGotItList() throws Exception {
        User user = createUser();
        send(HttpMethod.PUT, SAVED, user, "BANK_CHARGE", "a|2026-11|590");
        assertThat(list(user)).isEmpty();
    }

    @Test
    void aNewRepeatingPaymentCanWait_butIsNeverMarkedDone_andUnknownKindsAreRefused() {
        User user = createUser();
        assertThat(send(HttpMethod.PUT, SAVED, user, "NEW_RECURRING", "sample gym")).isEqualTo(HttpStatus.OK);
        assertThat(post(user, "NEW_RECURRING", "sample gym").getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(send(HttpMethod.PUT, SAVED, user, "SOMETHING", "x")).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(send(HttpMethod.PUT, SAVED, user, "BANK_CHARGE", "")).isEqualTo(HttpStatus.BAD_REQUEST);
    }
}
