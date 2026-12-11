package com.finora.security;

import com.finora.config.JwtProperties;
import io.jsonwebtoken.JwtBuilder;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * FYN-13: an access token has to name this deployment as its issuer and this API as its audience.
 * Every token here is signed with the service's own key, so the only thing that can make one fail
 * is the claim under test.
 */
class JwtServiceIssuerAudienceTest {

    private static final String SECRET = "test-secret-for-issuer-and-audience-checks-only-x";
    private static final String ISSUER = "https://app.example.test";
    private static final String AUDIENCE = "fynora-api";

    private JwtService jwtService;
    private final UUID userId = UUID.randomUUID();
    private final UUID sessionId = UUID.randomUUID();

    @BeforeEach
    void setUp() {
        jwtService = new JwtService(props(ISSUER, AUDIENCE));
    }

    private static JwtProperties props(String issuer, String audience) {
        JwtProperties props = new JwtProperties();
        props.setSecret(SECRET);
        props.setIssuer(issuer);
        props.setAudience(audience);
        props.setExpirationMs(900_000);
        return props;
    }

    /** A token signed with the service's own key, with whatever issuer/audience the test sets. */
    private JwtBuilder signed(Date issuedAt, Date expiry) {
        return Jwts.builder()
                .subject(userId.toString())
                .claim("sid", sessionId.toString())
                .issuedAt(issuedAt)
                .expiration(expiry)
                .signWith(Keys.hmacShaKeyFor(SECRET.getBytes(StandardCharsets.UTF_8)));
    }

    private static Date inMinutes(long minutes) {
        return new Date(System.currentTimeMillis() + minutes * 60_000);
    }

    @Test
    void aTokenThisServiceMintsNamesItsIssuerAndAudienceAndIsAccepted() {
        String token = jwtService.generateToken(userId, "someone@example.test", sessionId, "USER");

        var claims = Jwts.parser().verifyWith(Keys.hmacShaKeyFor(SECRET.getBytes(StandardCharsets.UTF_8)))
                .build().parseSignedClaims(token).getPayload();
        assertThat(claims.getIssuer()).isEqualTo(ISSUER);
        assertThat(claims.getAudience()).containsExactly(AUDIENCE);

        assertThat(jwtService.isTokenValid(token)).isTrue();
        assertThat(jwtService.extractUserId(token)).isEqualTo(userId);
        assertThat(jwtService.extractSessionId(token)).isEqualTo(sessionId);
        assertThat(jwtService.sessionOfSignedToken(token))
                .contains(new JwtService.SignedSession(userId, sessionId));
    }

    @Test
    void aTokenFromAnotherDeploymentSignedWithTheSameKeyIsRefused() {
        // What a Dev token would look like if Dev and production ever shared JWT_SECRET.
        String token = signed(new Date(), inMinutes(15))
                .issuer("https://dev-app.example.test").audience().add(AUDIENCE).and()
                .compact();

        assertThat(jwtService.isTokenValid(token)).isFalse();
        assertThat(jwtService.sessionOfSignedToken(token)).isEmpty();
    }

    @Test
    void aTokenFromAnotherDeploymentMintedByThatDeploymentsOwnServiceIsRefused() {
        JwtService otherDeployment = new JwtService(props("https://dev-app.example.test", AUDIENCE));
        String token = otherDeployment.generateToken(userId, "someone@example.test", sessionId, "USER");

        assertThat(otherDeployment.isTokenValid(token)).isTrue();
        assertThat(jwtService.isTokenValid(token)).isFalse();
    }

    @Test
    void aTokenForAnotherAudienceIsRefused() {
        String token = signed(new Date(), inMinutes(15))
                .issuer(ISSUER).audience().add("some-other-api").and()
                .compact();

        assertThat(jwtService.isTokenValid(token)).isFalse();
        assertThat(jwtService.sessionOfSignedToken(token)).isEmpty();
    }

    @Test
    void aTokenNamingTheIssuerButNoAudienceIsRefused() {
        String token = signed(new Date(), inMinutes(15)).issuer(ISSUER).compact();

        assertThat(jwtService.isTokenValid(token)).isFalse();
    }

    @Test
    void aTokenNamingTheAudienceButNoIssuerIsRefused() {
        String token = signed(new Date(), inMinutes(15)).audience().add(AUDIENCE).and().compact();

        assertThat(jwtService.isTokenValid(token)).isFalse();
    }

    @Test
    void aTokenWithNeitherClaimIssuedBeforeThisServerStartedIsStillAccepted() {
        // The shape every token had before FYN-13: minted by the previous version of the server a
        // few minutes before this one started. A deploy must not sign its holder out.
        String token = signed(new Date(System.currentTimeMillis() - 5 * 60_000), inMinutes(10)).compact();

        assertThat(jwtService.isTokenValid(token)).isTrue();
        assertThat(jwtService.extractUserId(token)).isEqualTo(userId);
    }

    @Test
    void anExpiredTokenWithNeitherClaimFromBeforeThisServerStartedStillShowsItsSession() {
        // sessionOfSignedToken reads expired tokens on purpose (the phone app's stored token after
        // the app was closed); one minted by the previous server version must still be read.
        Date anHourAgo = new Date(System.currentTimeMillis() - 3_600_000);
        String token = signed(new Date(anHourAgo.getTime() - 900_000), anHourAgo).compact();

        assertThat(jwtService.sessionOfSignedToken(token))
                .contains(new JwtService.SignedSession(userId, sessionId));
    }

    @Test
    void aTokenWithNeitherClaimIssuedAfterThisServerStartedIsRefused() throws InterruptedException {
        // This version always writes both claims, so a token without them minted after it started
        // was not minted by it. Second precision on iat: wait past the next whole second.
        Thread.sleep(1_100);
        String token = signed(new Date(), inMinutes(15)).compact();

        assertThat(jwtService.isTokenValid(token)).isFalse();
        assertThat(jwtService.sessionOfSignedToken(token)).isEmpty();
    }

    @Test
    void aTokenWithNeitherClaimAndNoIssuedAtIsRefused() {
        String token = Jwts.builder()
                .subject(userId.toString())
                .claim("sid", sessionId.toString())
                .expiration(inMinutes(15))
                .signWith(Keys.hmacShaKeyFor(SECRET.getBytes(StandardCharsets.UTF_8)))
                .compact();

        assertThat(jwtService.isTokenValid(token)).isFalse();
    }

    @Test
    void anExpiredTokenFromAnotherDeploymentDoesNotShowItsSession() {
        Date anHourAgo = new Date(System.currentTimeMillis() - 3_600_000);
        String token = signed(new Date(anHourAgo.getTime() - 900_000), anHourAgo)
                .issuer("https://dev-app.example.test").audience().add(AUDIENCE).and()
                .compact();

        assertThat(jwtService.sessionOfSignedToken(token)).isEmpty();
    }

    @Test
    void aBlankIssuerOrAudienceStopsTheServiceFromStarting() {
        assertThatThrownBy(() -> new JwtService(props(" ", AUDIENCE)))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("app.jwt.issuer");
        assertThatThrownBy(() -> new JwtService(props(ISSUER, null)))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("app.jwt.audience");
    }
}
