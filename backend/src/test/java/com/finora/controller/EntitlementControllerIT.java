package com.finora.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.config.CacheConfig;
import com.finora.entity.User;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.service.SubscriptionService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.cache.CacheManager;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** D-28 PR4-A end to end -- a real user with a real FREE subscription (via SubscriptionService,
 *  the same path AuthService.createUserRecord/createOAuthUserRecord call on every signup) sees
 *  the right entitlement map back from the real database, not a mocked one. */
class EntitlementControllerIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private CacheManager caches;
    private final ObjectMapper mapper = new ObjectMapper();

    private User createUser() {
        User user = new User();
        user.setEmail("entitlement-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Entitlement IT Test User");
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

    @Test
    void aUserWithAFreeSubscription_seesBasicDashboardButNotFinoAi() throws Exception {
        User user = createUser();
        subscriptionService.provisionFreeSubscription(user.getId());

        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/entitlements", HttpMethod.GET, new HttpEntity<>(bearerFor(user)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode data = mapper.readTree(response.getBody()).get("data");
        assertThat(data.get("planCode").asText()).isEqualTo("FREE");
        assertThat(data.get("features").get("BASIC_DASHBOARD").asBoolean()).isTrue();
        // V99's own seed never grants FINO_AI to Free -- absent from the map entirely, same as
        // EntitlementService.hasEntitlement's own "no row = false" contract.
        assertThat(data.get("features").has("FINO_AI")).isFalse();
    }

    @Test
    void aUserWithNoSubscriptionAtAll_getsAnEmptyEntitlementMap_notAnError() throws Exception {
        User user = createUser(); // deliberately skips provisionFreeSubscription

        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/entitlements", HttpMethod.GET, new HttpEntity<>(bearerFor(user)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode data = mapper.readTree(response.getBody()).get("data");
        assertThat(data.get("planCode").isNull()).isTrue();
        // No plan, so no plan feature. QUICK_NOTES is not a plan feature: it is named for everyone while its
        // switch is on (V402 leaves it on), which is why it is the one key here.
        assertThat(data.get("features").fieldNames()).toIterable().containsExactly("QUICK_NOTES");
    }

    /** Quick note is free for everyone, so the phone is told about it on every plan and on none. */
    @Test
    void namesQuickNotesForAFreePlanWhileItsSwitchIsOn() throws Exception {
        User free = createUser();
        subscriptionService.provisionFreeSubscription(free.getId());
        User none = createUser();

        assertThat(featuresOf(free).get("QUICK_NOTES").asBoolean()).isTrue();
        assertThat(featuresOf(free).get("BASIC_DASHBOARD").asBoolean()).isTrue();
        assertThat(featuresOf(none).get("QUICK_NOTES").asBoolean()).isTrue();
    }

    /** The phone hides Quick note when the key is absent, so absent has to mean "off". */
    @Test
    void leavesQuickNotesOutWhileItsSwitchIsOff() throws Exception {
        User free = createUser();
        subscriptionService.provisionFreeSubscription(free.getId());

        quickNotes(false);
        try {
            assertThat(featuresOf(free).has("QUICK_NOTES")).isFalse();
            assertThat(featuresOf(free).get("BASIC_DASHBOARD").asBoolean()).isTrue();
        } finally {
            quickNotes(true);
        }
    }

    /** The two switches are independent: each key follows its own. */
    @Test
    void quickNotesAndTheNewAskFynDoNotDependOnEachOther() throws Exception {
        User free = createUser();
        subscriptionService.provisionFreeSubscription(free.getId());

        fynAnswers(true);
        quickNotes(false);
        try {
            assertThat(featuresOf(free).get("FYN_ANSWERS").asBoolean()).isTrue();
            assertThat(featuresOf(free).has("QUICK_NOTES")).isFalse();
        } finally {
            fynAnswers(false);
            quickNotes(true);
        }
    }

    private void quickNotes(boolean on) {
        jdbc.update("UPDATE feature_flags SET enabled = ? WHERE key = 'QUICK_NOTES'", on);
        caches.getCache(CacheConfig.FEATURE_FLAGS_CACHE).evict("QUICK_NOTES");
    }

    /** The apps draw the new Ask Fyn only when they see this key, so its absence has to mean "off". */
    @Test
    void theNewAskFynIsNamedOnlyWhileItsSwitchIsOn_andOnlyToSomeoneWithTheChat() throws Exception {
        User free = createUser();
        subscriptionService.provisionFreeSubscription(free.getId());
        User none = createUser();

        assertThat(featuresOf(free).has("FYN_ANSWERS")).isFalse();
        fynAnswers(true);
        try {
            assertThat(featuresOf(free).get("FYN_ANSWERS").asBoolean()).isTrue();
            assertThat(featuresOf(free).get("BASIC_DASHBOARD").asBoolean()).isTrue();
            assertThat(featuresOf(none).has("FYN_ANSWERS")).isFalse();
        } finally {
            fynAnswers(false);
        }
    }

    private void fynAnswers(boolean on) {
        jdbc.update("UPDATE feature_flags SET enabled = ? WHERE key = 'FYN_ANSWERS'", on);
        caches.getCache(CacheConfig.FEATURE_FLAGS_CACHE).evict("FYN_ANSWERS");
    }

    private JsonNode featuresOf(User user) throws Exception {
        return mapper.readTree(restTemplate.exchange("/api/v1/entitlements", HttpMethod.GET,
                new HttpEntity<>(bearerFor(user)), String.class).getBody()).get("data").get("features");
    }
}
