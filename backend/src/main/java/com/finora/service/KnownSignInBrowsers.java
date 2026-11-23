package com.finora.service;

import com.finora.entity.KnownSignInBrowser;
import com.finora.entity.User;
import com.finora.repository.KnownSignInBrowserRepository;
import com.finora.util.TokenHasher;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Service;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * Which browsers an account has already signed in on, so {@link SignInAlertNotifier} can stay quiet
 * when the owner signs in again on the same one.
 *
 * <h2>What counts as the same browser</h2>
 *
 * <p>The first sign-in on a browser hands it a random 256-bit token in an HttpOnly cookie
 * ({@link #COOKIE_NAME}). The server keeps only the token's SHA-256 hash, against the account that
 * signed in. A later sign-in to the SAME account that presents that token, within
 * {@link #window} of the browser's previous sign-in to it, is the same browser. Nothing else is:
 *
 * <ul>
 *   <li>Not the IP address. It changes on its own -- IPv6 privacy addresses rotate, and mobile
 *       networks hand out a new one -- so matching on it alerted the owner's own laptop. It also
 *       proves nothing: a neighbour on the same network has the same one.</li>
 *   <li>Not the labels ("Chrome" on "Mac"). Anyone on the same kind of browser shares them, which
 *       is why the first version of the alert went out on every sign-in instead.</li>
 * </ul>
 *
 * <p>Someone signing in on any other device does not hold the cookie, and is alerted. So is the
 * owner after clearing cookies, in a private window, or on a browser not used for
 * {@link #window}: the cost of a mistake is one email, in the safe direction.
 *
 * <h2>Why a token for this account only</h2>
 *
 * <p>A token is never adopted from the request: a sign-in that does not match a row for THIS
 * account gets a freshly minted token. Otherwise a value planted in the owner's browser (by a
 * sibling subdomain, which can set cookies for the API host) and registered first under the
 * attacker's own account could later be replayed from the attacker's browser as the owner's. Two
 * accounts of the same portal taking turns in one browser therefore alert each other's sign-ins;
 * that is the safe side to be wrong on.
 *
 * <h2>One cookie per portal</h2>
 *
 * <p>The user app and the admin portal call the same API host, so a browser has one cookie jar for
 * both. With one cookie name, an owner with an account in each (the same email, as the owner of
 * Fynora has) replaced one portal's token with the other's at every sign-in, and every sign-in in
 * either portal was alerted. So a {@code USER}-scope account's token lives in {@link #COOKIE_NAME}
 * and an {@code ADMIN}-scope account's in {@link #ADMIN_COOKIE_NAME}, chosen from the account's own
 * scope -- the same split, for the same reason, as {@code RefreshTokenCookie}.
 *
 * <h2>When a known browser is forgotten</h2>
 *
 * <p>Whenever the owner signs devices out ({@link RefreshTokenService}): signing one session out
 * in Settings forgets the browser that session was signed in on; a password, phone or email change
 * forgets every browser but the one making the change; a password reset, refresh-token theft
 * detection or an admin sign-out forgets them all. So the owner's response to an alert they did not
 * expect also makes the next sign-in from that browser alert again.
 *
 * <h2>Transactions</h2>
 *
 * <p>Called inside the sign-in's own transaction, like the alert rows themselves: a sign-in that
 * rolls back leaves no row behind, and its cookie then matches nothing, so the next sign-in on that
 * browser is alerted. It never records a browser for a sign-in that did not happen.
 */
@Service
public class KnownSignInBrowsers {

    /** Not prefixed {@code __Host-}: that would force {@code Path=/}, sending it with every API call
     *  rather than only with the auth endpoints that read it. A same-named cookie planted from a
     *  sibling subdomain cannot match a row (see the class comment), so it can only cause an alert. */
    public static final String COOKIE_NAME = "finora_known_browser";

    /** The admin portal's cookie; see "One cookie per portal". */
    public static final String ADMIN_COOKIE_NAME = "finora_admin_known_browser";

    /** The same path as the refresh cookie: every sign-in endpoint is under it, nothing else needs it. */
    static final String PATH = "/api/v1/auth";

    /** A tidy upper bound; a person does not sign in to one account on more browsers than this
     *  within the window, and a client that never keeps the cookie cannot grow the table unbounded. */
    static final int MAX_PER_ACCOUNT = 20;

    private static final int TOKEN_BYTES = 32;

    private final KnownSignInBrowserRepository repository;
    private final HttpServletRequest request;
    private final String sameSite;
    private final Duration window;
    private final Clock clock;
    private final SecureRandom secureRandom = new SecureRandom();

    @Autowired
    public KnownSignInBrowsers(KnownSignInBrowserRepository repository, HttpServletRequest request,
                               @Value("${app.security.refresh-cookie-same-site:Lax}") String sameSite,
                               @Value("${app.security.known-browser-days:30}") long windowDays) {
        this(repository, request, sameSite, Duration.ofDays(windowDays), Clock.systemUTC());
    }

    KnownSignInBrowsers(KnownSignInBrowserRepository repository, HttpServletRequest request,
                        String sameSite, Duration window, Clock clock) {
        this.repository = repository;
        this.request = request;
        this.sameSite = sameSite;
        this.window = window;
        this.clock = clock;
    }

    /**
     * Records that {@code userId} just signed in on the browser making this request, and says
     * whether it had already done so on this browser within the window.
     *
     * @param accountScope the account's scope, which picks the portal's cookie
     * @param sessionId the session this sign-in created
     * @return true for a browser this account has signed in on within the window; false for any
     *         other, including a request with no cookie at all
     */
    public boolean signedIn(UUID userId, String accountScope, UUID sessionId) {
        String cookieName = cookieNameFor(accountScope);
        Instant now = clock.instant();
        Instant cutoff = now.minus(window);
        repository.deleteStale(userId, cutoff);

        Map<String, String> presented = presentedTokensByHash(cookieName);
        Optional<KnownSignInBrowser> known = presented.isEmpty()
                ? Optional.empty()
                : repository.findByUserIdAndTokenHashIn(userId, presented.keySet()).stream()
                        // Strictly after the cutoff: a browser last used exactly one window ago is
                        // new again. deleteStale above already removed anything older.
                        .filter(row -> row.getLastSignInAt().isAfter(cutoff))
                        .max(Comparator.comparing(KnownSignInBrowser::getLastSignInAt));

        if (known.isPresent()) {
            KnownSignInBrowser row = known.get();
            row.setLastSignInAt(now);
            row.setSessionId(sessionId);
            repository.save(row);
            // The same token again, so the cookie's own lifetime runs from this sign-in too:
            // otherwise a browser used every day would still drop it one window after the first.
            writeCookie(cookieName, presented.get(row.getTokenHash()));
            return true;
        }

        String token = newToken();
        KnownSignInBrowser row = new KnownSignInBrowser();
        row.setUserId(userId);
        row.setTokenHash(TokenHasher.sha256(token));
        row.setSessionId(sessionId);
        row.setCreatedAt(now);
        row.setLastSignInAt(now);
        repository.save(row);
        trimToMax(userId);
        writeCookie(cookieName, token);
        return false;
    }

    /** {@link #ADMIN_COOKIE_NAME} for an {@code ADMIN}-scope account, {@link #COOKIE_NAME} for anything
     *  else -- the same rule as {@code RefreshTokenCookie.portalOf}. */
    static String cookieNameFor(String accountScope) {
        return User.SCOPE_ADMIN.equalsIgnoreCase(accountScope) ? ADMIN_COOKIE_NAME : COOKIE_NAME;
    }

    private Map<String, String> presentedTokensByHash(String cookieName) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) return Map.of();
        // Every cookie of the name, not the first: a planted one must not hide the real one.
        return Arrays.stream(cookies)
                .filter(c -> cookieName.equals(c.getName()))
                .map(Cookie::getValue)
                .filter(v -> v != null && !v.isBlank())
                .collect(Collectors.toMap(TokenHasher::sha256, v -> v, (a, b) -> a));
    }

    private void trimToMax(UUID userId) {
        List<KnownSignInBrowser> rows = repository.findByUserIdOrderByLastSignInAtDesc(userId);
        if (rows.size() > MAX_PER_ACCOUNT) {
            repository.deleteAll(rows.subList(MAX_PER_ACCOUNT, rows.size()));
        }
    }

    private String newToken() {
        byte[] bytes = new byte[TOKEN_BYTES];
        secureRandom.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /**
     * Written straight onto the current response, not returned to the controller: every sign-in
     * path (password, codes, Google, Apple, reactivation, the suspended screen's refusal) reaches
     * this through {@link SignInAlertNotifier}, and threading a cookie back through each of them
     * would be eight places to forget one. Outside a web request (a job, a test calling the service
     * directly) there is no browser to give it to, and nothing is written.
     */
    private void writeCookie(String cookieName, String token) {
        RequestAttributes attributes = RequestContextHolder.getRequestAttributes();
        if (!(attributes instanceof ServletRequestAttributes servlet)) return;
        HttpServletResponse response = servlet.getResponse();
        if (response == null) return;
        ResponseCookie cookie = ResponseCookie.from(cookieName, token)
                .httpOnly(true)
                .secure(true)
                .sameSite(sameSite)
                .path(PATH)
                // Outlives the window by nothing: past it the row is gone and the token useless.
                .maxAge(window)
                .build();
        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());
    }

    /** Signing one session out forgets the browser it was signed in on. */
    public void forgetSession(UUID userId, UUID sessionId) {
        repository.deleteByUserIdAndSessionId(userId, sessionId);
    }

    /** Signing every other device out forgets every other browser. */
    public void forgetAllBut(UUID userId, UUID currentSessionId) {
        repository.deleteOtherSessionsOfUser(userId, currentSessionId);
    }

    /** Signing out everywhere forgets every browser. */
    public void forgetAll(UUID userId) {
        repository.deleteByUserId(userId);
    }
}
