package com.finora.service;

import com.finora.entity.KnownSignInBrowser;
import com.finora.repository.KnownSignInBrowserRepository;
import com.finora.util.TokenHasher;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class KnownSignInBrowsersTest {

    private static final Instant NOW = Instant.parse("2031-03-04T10:00:00Z");
    private static final Duration WINDOW = Duration.ofDays(30);
    private static final String TOKEN = "the-browsers-own-token";

    private KnownSignInBrowserRepository repository;
    private MockHttpServletRequest request;
    private MockHttpServletResponse response;
    private KnownSignInBrowsers known;
    private UUID userId;
    private UUID sessionId;

    @BeforeEach
    void setUp() {
        repository = mock(KnownSignInBrowserRepository.class);
        request = new MockHttpServletRequest();
        response = new MockHttpServletResponse();
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request, response));
        known = new KnownSignInBrowsers(repository, request, "Lax", WINDOW, Clock.fixed(NOW, ZoneOffset.UTC));
        userId = UUID.randomUUID();
        sessionId = UUID.randomUUID();
    }

    @AfterEach
    void tearDown() {
        RequestContextHolder.resetRequestAttributes();
    }

    private KnownSignInBrowser row(String token, Instant lastSignInAt) {
        KnownSignInBrowser row = new KnownSignInBrowser();
        row.setUserId(userId);
        row.setTokenHash(TokenHasher.sha256(token));
        row.setLastSignInAt(lastSignInAt);
        row.setCreatedAt(lastSignInAt);
        return row;
    }

    private void accountHas(KnownSignInBrowser row) {
        when(repository.findByUserIdAndTokenHashIn(eq(userId), anyCollection())).thenAnswer(inv -> {
            java.util.Collection<?> hashes = inv.getArgument(1);
            return hashes.contains(row.getTokenHash()) ? List.of(row) : List.of();
        });
    }

    private KnownSignInBrowser saved() {
        ArgumentCaptor<KnownSignInBrowser> saved = ArgumentCaptor.forClass(KnownSignInBrowser.class);
        verify(repository).save(saved.capture());
        return saved.getValue();
    }

    private String setCookie() {
        return response.getHeader(HttpHeaders.SET_COOKIE);
    }

    @Test
    void aRequestWithNoCookie_isNew_andIsGivenATokenWhoseHashIsStored() {
        assertThat(known.signedIn(userId, "USER", sessionId)).isFalse();

        KnownSignInBrowser stored = saved();
        assertThat(stored.getUserId()).isEqualTo(userId);
        assertThat(stored.getSessionId()).isEqualTo(sessionId);
        assertThat(stored.getLastSignInAt()).isEqualTo(NOW);

        String cookie = setCookie();
        assertThat(cookie)
                .startsWith(KnownSignInBrowsers.COOKIE_NAME + "=")
                .contains("Path=/api/v1/auth", "Max-Age=" + WINDOW.toSeconds(), "Secure", "HttpOnly", "SameSite=Lax");
        String token = cookie.substring(cookie.indexOf('=') + 1, cookie.indexOf(';'));
        assertThat(token).as("256 random bits, base64url").hasSize(43);
        assertThat(stored.getTokenHash()).as("only the hash is kept").isEqualTo(TokenHasher.sha256(token));
    }

    @Test
    void theSameBrowserAgain_isKnown_itsRowMovesToThisSignIn_andItsCookieIsRenewed() {
        KnownSignInBrowser row = row(TOKEN, NOW.minus(Duration.ofDays(3)));
        accountHas(row);
        request.setCookies(new Cookie(KnownSignInBrowsers.COOKIE_NAME, TOKEN));

        assertThat(known.signedIn(userId, "USER", sessionId)).isTrue();

        assertThat(saved()).isSameAs(row);
        assertThat(row.getLastSignInAt()).isEqualTo(NOW);
        assertThat(row.getSessionId()).isEqualTo(sessionId);
        assertThat(setCookie()).as("same token, lifetime counted from now")
                .startsWith(KnownSignInBrowsers.COOKIE_NAME + "=" + TOKEN + ";")
                .contains("Max-Age=" + WINDOW.toSeconds());
    }

    @Test
    void aCookieThisAccountHasNoRowFor_isNew_andIsNotAdopted() {
        accountHas(row("some-other-token", NOW.minus(Duration.ofDays(1))));
        request.setCookies(new Cookie(KnownSignInBrowsers.COOKIE_NAME, "planted-or-another-accounts"));

        assertThat(known.signedIn(userId, "USER", sessionId)).isFalse();

        assertThat(saved().getTokenHash()).isNotEqualTo(TokenHasher.sha256("planted-or-another-accounts"));
        assertThat(setCookie()).doesNotContain("planted-or-another-accounts");
    }

    /** A planted cookie of the same name must not hide the browser's real one. */
    @Test
    void withTwoCookiesOfTheName_eitherOneMatchingIsEnough() {
        accountHas(row(TOKEN, NOW.minus(Duration.ofDays(1))));
        request.setCookies(new Cookie(KnownSignInBrowsers.COOKIE_NAME, "planted"),
                new Cookie(KnownSignInBrowsers.COOKIE_NAME, TOKEN));

        assertThat(known.signedIn(userId, "USER", sessionId)).isTrue();
    }

    // --- The boundary: the browser's previous sign-in to this account, 30 days back. ---

    @Test
    void lastUsedOneSecondInsideTheWindow_isKnown() {
        accountHas(row(TOKEN, NOW.minus(WINDOW).plusSeconds(1)));
        request.setCookies(new Cookie(KnownSignInBrowsers.COOKIE_NAME, TOKEN));

        assertThat(known.signedIn(userId, "USER", sessionId)).isTrue();
    }

    @Test
    void lastUsedExactlyOneWindowAgo_isNewAgain() {
        accountHas(row(TOKEN, NOW.minus(WINDOW)));
        request.setCookies(new Cookie(KnownSignInBrowsers.COOKIE_NAME, TOKEN));

        assertThat(known.signedIn(userId, "USER", sessionId)).isFalse();
    }

    @Test
    void lastUsedOneSecondPastTheWindow_isNewAgain() {
        accountHas(row(TOKEN, NOW.minus(WINDOW).minusSeconds(1)));
        request.setCookies(new Cookie(KnownSignInBrowsers.COOKIE_NAME, TOKEN));

        assertThat(known.signedIn(userId, "USER", sessionId)).isFalse();
    }

    @Test
    void rowsPastTheWindowAreDroppedOnEverySignIn() {
        known.signedIn(userId, "USER", sessionId);

        verify(repository).deleteStale(userId, NOW.minus(WINDOW));
    }

    @Test
    void anAccountKeepsAtMostTwentyBrowsers_theLeastRecentlyUsedGoFirst() {
        List<KnownSignInBrowser> rows = new ArrayList<>();
        for (int i = 0; i < KnownSignInBrowsers.MAX_PER_ACCOUNT + 2; i++) {
            rows.add(row("token-" + i, NOW.minusSeconds(i)));
        }
        when(repository.findByUserIdOrderByLastSignInAtDesc(userId)).thenReturn(rows);

        known.signedIn(userId, "USER", sessionId);

        verify(repository).deleteAll(rows.subList(KnownSignInBrowsers.MAX_PER_ACCOUNT, rows.size()));
    }

    /** An admin-portal account reads and writes its own cookie, never the user app's. */
    @Test
    void anAdminAccountUsesTheAdminCookie_andIgnoresTheUserAppsOne() {
        accountHas(row(TOKEN, NOW.minus(Duration.ofDays(1))));
        request.setCookies(new Cookie(KnownSignInBrowsers.COOKIE_NAME, TOKEN));

        assertThat(known.signedIn(userId, "ADMIN", sessionId))
                .as("the user app's cookie is not presented on the admin's behalf").isFalse();
        assertThat(setCookie()).startsWith(KnownSignInBrowsers.ADMIN_COOKIE_NAME + "=");

        response.reset();
        request.setCookies(new Cookie(KnownSignInBrowsers.ADMIN_COOKIE_NAME, TOKEN));
        assertThat(known.signedIn(userId, "ADMIN", sessionId)).isTrue();
        assertThat(setCookie()).startsWith(KnownSignInBrowsers.ADMIN_COOKIE_NAME + "=" + TOKEN + ";");
    }

    @Test
    void theCookieNameFollowsTheAccountsScope_anythingButAdminIsTheUserApp() {
        assertThat(KnownSignInBrowsers.cookieNameFor("ADMIN")).isEqualTo(KnownSignInBrowsers.ADMIN_COOKIE_NAME);
        assertThat(KnownSignInBrowsers.cookieNameFor("admin")).isEqualTo(KnownSignInBrowsers.ADMIN_COOKIE_NAME);
        assertThat(KnownSignInBrowsers.cookieNameFor("USER")).isEqualTo(KnownSignInBrowsers.COOKIE_NAME);
        assertThat(KnownSignInBrowsers.cookieNameFor(null)).isEqualTo(KnownSignInBrowsers.COOKIE_NAME);
    }

    /** Outside a web request there is no browser to hand a cookie to; it still answers. */
    @Test
    void withNoResponseBound_noCookieIsWritten_andNothingThrows() {
        RequestContextHolder.resetRequestAttributes();

        assertThat(known.signedIn(userId, "USER", sessionId)).isFalse();
        assertThat(setCookie()).isNull();
    }

    @Test
    void aKnownBrowserIsNeverWrittenTwice() {
        accountHas(row(TOKEN, NOW.minus(Duration.ofDays(1))));
        request.setCookies(new Cookie(KnownSignInBrowsers.COOKIE_NAME, TOKEN));

        known.signedIn(userId, "USER", sessionId);

        verify(repository, never()).findByUserIdOrderByLastSignInAtDesc(any());
        assertThat(response.getHeaders(HttpHeaders.SET_COOKIE)).hasSize(1);
    }
}
