package com.finora.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.repository.UserRepository;
import com.finora.security.RefreshTokenCookie;
import com.finora.service.KnownSignInBrowsers;
import com.finora.service.RefreshTokenService;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * The new-sign-in alert is sent for a browser or device the account has not recently signed in on,
 * and not for the owner signing in again on the same browser -- whatever IP address that browser
 * now has. Real sign-ins over HTTP, against the real tables; every assertion is scoped to a freshly
 * made user, because the notifications table is shared by the whole suite.
 *
 * <p>The addresses are documentation-range IPv6 (2001:db8::/32) changing in their lower bits, the
 * way an IPv6 privacy address or a mobile network changes between one sign-in and the next.
 */
@AutoConfigureMockMvc
class SignInAlertKnownBrowserIT extends AbstractIntegrationTest {

    private static final String PASSWORD = "SecurePass123";
    private static final String MAC_CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
            + "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    private static final String FIRST_ADDRESS = "2001:db8:aaaa:1::10";
    private static final String LATER_ADDRESS = "2001:db8:bbbb:2::20";

    @Autowired private MockMvc mockMvc;
    @Autowired private ObjectMapper objectMapper;
    @Autowired private UserRepository userRepository;
    @Autowired private JdbcTemplate jdbcTemplate;
    @Autowired private PasswordEncoder passwordEncoder;
    @Autowired private RefreshTokenService refreshTokenService;

    private User newUser() {
        User user = new User();
        user.setEmail("known-browser-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash(passwordEncoder.encode(PASSWORD));
        user.setFullName("Known Browser");
        user.setPhoneVerified(true);
        user.setEmailVerified(true);
        return userRepository.save(user);
    }

    /** Signs in from {@code address} as Chrome on a Mac, presenting {@code knownBrowserToken} if not null. */
    private MvcResult signIn(User user, String address, String knownBrowserToken) throws Exception {
        MockHttpServletRequestBuilder request = post("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .header("User-Agent", MAC_CHROME)
                .with(r -> { r.setRemoteAddr(address); return r; })
                .content(objectMapper.writeValueAsString(Map.of(
                        "identifier", user.getEmail(), "password", PASSWORD, "scope", "USER")));
        if (knownBrowserToken != null) {
            request.cookie(new Cookie(KnownSignInBrowsers.COOKIE_NAME, knownBrowserToken));
        }
        return mockMvc.perform(request).andExpect(status().isOk()).andReturn();
    }

    /** The token in the known-browser Set-Cookie of this response, or null if it set none. */
    private static String knownBrowserToken(MvcResult result) {
        String prefix = KnownSignInBrowsers.COOKIE_NAME + "=";
        return result.getResponse().getHeaders(HttpHeaders.SET_COOKIE).stream()
                .filter(header -> header.startsWith(prefix))
                .map(header -> header.substring(prefix.length(), header.indexOf(';')))
                .findFirst().orElse(null);
    }

    private List<Map<String, Object>> alertsFor(UUID userId) {
        return jdbcTemplate.queryForList(
                "SELECT channel, message FROM notifications WHERE user_id = ? AND type = 'NEW_SIGN_IN' ORDER BY created_at, channel",
                userId);
    }

    private UUID latestSessionOf(UUID userId) {
        return jdbcTemplate.queryForObject(
                "SELECT session_id FROM refresh_tokens WHERE user_id = ? ORDER BY created_at DESC LIMIT 1",
                UUID.class, userId);
    }

    /** The owner's case: the same laptop and browser, a new IPv6 address. One alert, for the first. */
    @Test
    void theSameBrowserSigningInAgainFromAChangedAddress_isNotAlertedAgain() throws Exception {
        User user = newUser();

        String token = knownBrowserToken(signIn(user, FIRST_ADDRESS, null));
        assertThat(token).as("the first sign-in hands the browser its token").isNotNull();
        assertThat(alertsFor(user.getId())).hasSize(2);

        signIn(user, LATER_ADDRESS, token);
        signIn(user, FIRST_ADDRESS, token);

        assertThat(alertsFor(user.getId()))
                .as("still only the first sign-in's email and push")
                .hasSize(2);
        assertThat(jdbcTemplate.queryForObject(
                "SELECT count(*) FROM refresh_tokens WHERE user_id = ?", Long.class, user.getId()))
                .as("the later sign-ins did happen: three sessions")
                .isEqualTo(3L);
    }

    /** Someone on another device has no token. Same address and same browser labels as the owner
     *  even, and they are still alerted: nothing about the request but the token counts. */
    @Test
    void aSignInWithoutTheToken_isAlerted_evenFromTheSameAddressAndKindOfBrowser() throws Exception {
        User user = newUser();
        knownBrowserToken(signIn(user, FIRST_ADDRESS, null));

        signIn(user, FIRST_ADDRESS, null);

        assertThat(alertsFor(user.getId())).hasSize(4);
        assertThat((String) alertsFor(user.getId()).get(2).get("message"))
                .contains("Device: Mac.").contains("App or browser: Chrome.").contains("IP address: " + FIRST_ADDRESS);
    }

    /** A token another account's sign-in was given does not make this account's sign-in familiar. */
    @Test
    void aTokenFromAnotherAccount_isAlerted() throws Exception {
        User other = newUser();
        String othersToken = knownBrowserToken(signIn(other, FIRST_ADDRESS, null));
        User user = newUser();

        MvcResult result = signIn(user, FIRST_ADDRESS, othersToken);

        assertThat(alertsFor(user.getId())).hasSize(2);
        assertThat(knownBrowserToken(result)).as("given a token of its own, not the one it presented")
                .isNotNull().isNotEqualTo(othersToken);
    }

    /** A token the server never issued is a new browser. */
    @Test
    void aMadeUpToken_isAlerted() throws Exception {
        User user = newUser();

        signIn(user, FIRST_ADDRESS, "made-up-token");

        assertThat(alertsFor(user.getId())).hasSize(2);
    }

    // --- The 30-day boundary, measured from the browser's previous sign-in to the account. ---

    @Test
    void aBrowserLastUsedTwentyNineDaysAgo_isStillKnown() throws Exception {
        User user = newUser();
        String token = knownBrowserToken(signIn(user, FIRST_ADDRESS, null));
        jdbcTemplate.update("UPDATE known_sign_in_browsers SET last_sign_in_at = now() - interval '29 days' WHERE user_id = ?",
                user.getId());

        signIn(user, LATER_ADDRESS, token);

        assertThat(alertsFor(user.getId())).hasSize(2);
    }

    @Test
    void aBrowserLastUsedJustOverThirtyDaysAgo_isNewAgain() throws Exception {
        User user = newUser();
        String token = knownBrowserToken(signIn(user, FIRST_ADDRESS, null));
        jdbcTemplate.update("UPDATE known_sign_in_browsers SET last_sign_in_at = now() - interval '30 days 1 minute' WHERE user_id = ?",
                user.getId());

        signIn(user, LATER_ADDRESS, token);

        assertThat(alertsFor(user.getId())).hasSize(4);
    }

    /** Each recognised sign-in restarts the 30 days, so a browser in regular use stays known. */
    @Test
    void aRecognisedSignInRestartsTheWindow() throws Exception {
        User user = newUser();
        String token = knownBrowserToken(signIn(user, FIRST_ADDRESS, null));
        jdbcTemplate.update("UPDATE known_sign_in_browsers SET last_sign_in_at = now() - interval '29 days' WHERE user_id = ?",
                user.getId());

        MvcResult again = signIn(user, LATER_ADDRESS, token);

        assertThat(knownBrowserToken(again)).as("the same token, re-sent so the cookie lasts too").isEqualTo(token);
        assertThat(jdbcTemplate.queryForObject(
                "SELECT last_sign_in_at > now() - interval '1 minute' FROM known_sign_in_browsers WHERE user_id = ?",
                Boolean.class, user.getId())).isTrue();
    }

    // --- Forgetting: the owner's answer to an alert they did not expect. ---

    /** Signing one device out in Settings forgets the browser it was signed in on. */
    @Test
    void signingThatSessionOutInSettings_forgetsTheBrowser() throws Exception {
        User user = newUser();
        String token = knownBrowserToken(signIn(user, FIRST_ADDRESS, null));
        UUID tokenRowId = jdbcTemplate.queryForObject(
                "SELECT id FROM refresh_tokens WHERE user_id = ? AND session_id = ?", UUID.class,
                user.getId(), latestSessionOf(user.getId()));

        refreshTokenService.revokeSession(user.getId(), tokenRowId);
        signIn(user, LATER_ADDRESS, token);

        assertThat(alertsFor(user.getId())).hasSize(4);
    }

    /** A password, phone or email change keeps the browser that made it and forgets the rest. */
    @Test
    void signingOutOtherDevices_forgetsEveryOtherBrowser_butNotTheOneMakingTheChange() throws Exception {
        User user = newUser();
        String strangers = knownBrowserToken(signIn(user, FIRST_ADDRESS, null));
        String owners = knownBrowserToken(signIn(user, LATER_ADDRESS, null));
        UUID ownersSession = latestSessionOf(user.getId());

        refreshTokenService.revokeAllOtherSessionsForUser(user.getId(), ownersSession);
        signIn(user, LATER_ADDRESS, owners);
        assertThat(alertsFor(user.getId())).as("the owner's browser is still known").hasSize(4);

        signIn(user, FIRST_ADDRESS, strangers);
        assertThat(alertsFor(user.getId())).as("the other browser was forgotten").hasSize(6);
    }

    /** A password reset, theft detection or admin sign-out forgets every browser. */
    @Test
    void signingOutEverywhere_forgetsEveryBrowser() throws Exception {
        User user = newUser();
        String token = knownBrowserToken(signIn(user, FIRST_ADDRESS, null));

        refreshTokenService.revokeAllForUser(user.getId());
        signIn(user, FIRST_ADDRESS, token);

        assertThat(alertsFor(user.getId())).hasSize(4);
    }

    /**
     * The owner signs out, and the same browser asks for a refresh with the cookie that sign-out
     * has not cleared yet (a page reloading while the sign-out is still out). That is one browser
     * asking twice, not a theft, so nothing is forgotten: signing in again on that browser is not
     * announced. Read as theft until 2026-12-30, which forgot every browser and sent the owner a
     * "new sign-in" email for the browser they had used that morning.
     */
    @Test
    void aRefreshCrossingTheBrowsersOwnSignOut_doesNotMakeItsNextSignInANewOne() throws Exception {
        User user = newUser();
        MvcResult first = signIn(user, FIRST_ADDRESS, null);
        String token = knownBrowserToken(first);
        String refreshCookie = cookieValue(first, RefreshTokenCookie.NAME);
        assertThat(refreshCookie).isNotNull();
        assertThat(alertsFor(user.getId())).hasSize(2);

        mockMvc.perform(post("/api/v1/auth/logout")
                        .with(r -> { r.setRemoteAddr(FIRST_ADDRESS); return r; })
                        .cookie(new Cookie(RefreshTokenCookie.NAME, refreshCookie)))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/v1/auth/refresh")
                        .with(r -> { r.setRemoteAddr(FIRST_ADDRESS); return r; })
                        .cookie(new Cookie(RefreshTokenCookie.NAME, refreshCookie)))
                .andExpect(status().isUnauthorized());

        signIn(user, FIRST_ADDRESS, token);

        assertThat(alertsFor(user.getId()))
                .as("still only the first sign-in's email and push")
                .hasSize(2);
    }

    private static String cookieValue(MvcResult result, String name) {
        String prefix = name + "=";
        return result.getResponse().getHeaders(HttpHeaders.SET_COOKIE).stream()
                .filter(header -> header.startsWith(prefix))
                .map(header -> header.substring(prefix.length(), header.indexOf(';')))
                .findFirst().orElse(null);
    }

    /** The cookie travels alongside the refresh cookie, not instead of it, and holds only a token. */
    @Test
    void theResponseCarriesBothCookies_andTheServerKeepsOnlyAHash() throws Exception {
        User user = newUser();

        MvcResult result = signIn(user, FIRST_ADDRESS, null);

        List<String> setCookies = result.getResponse().getHeaders(HttpHeaders.SET_COOKIE);
        assertThat(setCookies).anySatisfy(c -> assertThat(c).startsWith(RefreshTokenCookie.NAME + "="));
        assertThat(setCookies).anySatisfy(c -> assertThat(c)
                .startsWith(KnownSignInBrowsers.COOKIE_NAME + "=")
                .contains("Path=/api/v1/auth", "HttpOnly", "Secure", "SameSite=Lax", "Max-Age=2592000"));

        String token = knownBrowserToken(result);
        Map<String, Object> row = jdbcTemplate.queryForMap(
                "SELECT token_hash, session_id FROM known_sign_in_browsers WHERE user_id = ?", user.getId());
        assertThat(row.get("token_hash")).isEqualTo(com.finora.util.TokenHasher.sha256(token)).isNotEqualTo(token);
        assertThat(row.get("session_id")).isEqualTo(latestSessionOf(user.getId()));
    }

    /** A wrong password is not a sign-in: no browser is remembered. */
    @Test
    void aWrongPasswordRemembersNoBrowser() throws Exception {
        User user = newUser();

        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("User-Agent", MAC_CHROME)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "identifier", user.getEmail(), "password", "NotThePassword1", "scope", "USER"))))
                .andExpect(status().isUnauthorized());

        assertThat(jdbcTemplate.queryForObject(
                "SELECT count(*) FROM known_sign_in_browsers WHERE user_id = ?", Long.class, user.getId())).isZero();
    }

    // --- One browser, a user-portal account and an admin-portal account (the owner's own setup). ---

    /**
     * The user app and the admin portal both call the same API host, so a browser holds one cookie
     * jar for both. An owner who signs in to each in turn, with an account of each scope on the same
     * email, must be recognised by both: each portal's sign-in must not wipe the other's token.
     */
    @Test
    void aUserAccountAndAnAdminAccountTakingTurnsInOneBrowser_areEachRecognised() throws Exception {
        User user = newUser();
        User admin = new User();
        admin.setEmail(user.getEmail());
        admin.setPasswordHash(passwordEncoder.encode(PASSWORD));
        admin.setFullName("Known Browser Admin");
        admin.setAccountScope(User.SCOPE_ADMIN);
        admin.setPhoneVerified(true);
        admin.setEmailVerified(true);
        admin = userRepository.save(admin);

        Map<String, String> jar = new java.util.HashMap<>();
        signInWithJar(user, "USER", jar);
        signInWithJar(admin, "ADMIN", jar);
        signInWithJar(user, "USER", jar);
        signInWithJar(admin, "ADMIN", jar);
        signInWithJar(user, "USER", jar);

        assertThat(alertsFor(user.getId())).as("only the user account's first sign-in on this browser").hasSize(2);
        assertThat(alertsFor(admin.getId())).as("only the admin account's first sign-in on this browser").hasSize(2);
    }

    /** Signs in as a browser would: sending every known-browser cookie in {@code jar}, then storing
     *  whatever known-browser cookies the response sets. */
    private void signInWithJar(User user, String scope, Map<String, String> jar) throws Exception {
        MockHttpServletRequestBuilder request = post("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .header("User-Agent", MAC_CHROME)
                .with(r -> { r.setRemoteAddr(FIRST_ADDRESS); return r; })
                .content(objectMapper.writeValueAsString(Map.of(
                        "identifier", user.getEmail(), "password", PASSWORD, "scope", scope)));
        if (!jar.isEmpty()) {
            request.cookie(jar.entrySet().stream()
                    .map(e -> new Cookie(e.getKey(), e.getValue())).toArray(Cookie[]::new));
        }
        MvcResult result = mockMvc.perform(request).andExpect(status().isOk()).andReturn();
        for (String header : result.getResponse().getHeaders(HttpHeaders.SET_COOKIE)) {
            String name = header.substring(0, header.indexOf('='));
            if (name.contains("known_browser")) {
                jar.put(name, header.substring(name.length() + 1, header.indexOf(';')));
            }
        }
    }
}
