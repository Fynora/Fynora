package com.finora.security.crossuser;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.service.AccountPurgeSweepService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Shared setup for the cross-user refusal suite (security finding FYN-16).
 *
 * <p>Every customer endpoint that takes the id of a stored record must refuse that id when it belongs
 * to someone else. The services check this today. These tests make sure a later change cannot drop the
 * check without a test failing. Each test class covers one controller and does three things:
 *
 * <ol>
 *   <li>stores a record for {@link #owner}, then has {@link #intruder} call each id-taking endpoint
 *       with that record's id, and expects a refusal ({@link #assertRefused});</li>
 *   <li>reads the record back from the database and checks the attempt changed nothing;</li>
 *   <li>has the owner make the same call and checks it gets past the ownership check
 *       ({@link #assertReached}). Without that control, a mistyped path, a missing feature switch or
 *       a validation error would also give 404 or 400, and the refusal test would pass without
 *       testing anything.</li>
 * </ol>
 *
 * <p>A refusal is 403 or 404. The codebase uses both today (finding FYN-12); this suite does not pin
 * one, because what matters here is that the request fails and nothing leaks or changes.
 */
abstract class CrossUserRefusalSupport extends AbstractIntegrationTest {

    private static final Set<Integer> REFUSED = Set.of(HttpStatus.FORBIDDEN.value(), HttpStatus.NOT_FOUND.value());

    @Autowired protected TestRestTemplate rest;
    @Autowired protected UserRepository userRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private AccountPurgeSweepService purge;

    protected final ObjectMapper json = new ObjectMapper().findAndRegisterModules();

    /** The user whose records the test stores. */
    protected User owner;
    /** A second, ordinary signed-in customer who tries to reach the owner's records. */
    protected User intruder;

    @BeforeEach
    void createTheTwoCustomers() {
        owner = customer("owner");
        intruder = customer("intruder");
    }

    /**
     * Every integration test class shares one database, and rows left behind have broken other tests
     * before (a leftover row picked up by an unscoped, LIMITed query elsewhere). These tests store
     * accounts, statements, bank links and Premium subscriptions, so both customers are removed
     * afterwards through the app's own account-deletion purge, the path
     * {@code AccountDeletionTableCoverageIT} holds to every table that stores a user id.
     */
    @AfterEach
    void deleteTheTwoCustomers() {
        for (User user : new User[] {owner, intruder}) {
            purge.adminPurge(user.getId(), user.getId());
            assertThat(userRepository.findById(user.getId()).orElseThrow().isDeleted())
                    .as("cleanup purge of %s finished", user.getId()).isTrue();
        }
    }

    protected User customer(String role) {
        User user = new User();
        user.setEmail("cross-user-" + role + "-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Cross User " + role);
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    /** Calls the API as {@code user}. A non-null {@code body} is sent as JSON. */
    protected ResponseEntity<String> call(User user, HttpMethod method, String path, Object body) {
        HttpHeaders headers = TestSessions.bearerFor(jwtService, refreshTokens, user);
        if (body != null) headers.setContentType(MediaType.APPLICATION_JSON);
        return rest.exchange(path, method, new HttpEntity<>(body, headers), String.class);
    }

    protected ResponseEntity<String> call(User user, HttpMethod method, String path) {
        return call(user, method, path, null);
    }

    /**
     * The intruder's request failed as a refusal, and the response carries none of the owner's
     * values. {@code ownerValues} should include something only the owner's record holds (a name, a
     * file name), so a refusal that still echoes the record is caught.
     */
    protected static void assertRefused(ResponseEntity<String> response, String... ownerValues) {
        assertThat(response.getStatusCode().value())
                .as("another customer's id must be refused with 403 or 404; body: %s", response.getBody())
                .isIn(REFUSED);
        String body = response.getBody() == null ? "" : response.getBody();
        for (String value : ownerValues) {
            assertThat(body).as("the refusal must not echo the owner's data").doesNotContain(value);
        }
    }

    /**
     * The owner's own request got past routing, authentication and the ownership check. It may still
     * fail later for a business reason (a file that does not parse, a link in the wrong state), which
     * is fine: this is the control that proves the refusal above came from the ownership check.
     */
    protected static void assertReached(ResponseEntity<String> response) {
        assertThat(response.getStatusCode().value())
                .as("the owner's own request must reach the service; body: %s", response.getBody())
                .isNotIn(401, 403, 404, 405);
    }
}
