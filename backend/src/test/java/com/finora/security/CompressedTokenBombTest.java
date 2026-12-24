package com.finora.security;

import com.auth0.jwk.Jwk;
import com.auth0.jwk.JwkProvider;
import com.finora.config.JwtProperties;
import com.finora.integrations.apple.login.AppleIdTokenVerifierService;
import com.finora.integrations.apple.login.AppleLoginProperties;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import java.lang.management.ManagementFactory;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.crypto.SecretKey;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * A small token that unpacks to something huge must be refused before it is unpacked.
 *
 * <p>GHSA-j78m-9g88-c867 (jjwt unpacks a compressed encrypted token without a size limit) is accepted
 * in scripts/check-dependency-advisories.py because it needs a parser that holds a decryption key,
 * and neither parser here does: {@link JwtService} only verifies our own signature, and the Apple
 * verifier only has Apple's public key. This test is the measured half of that reason. It counts the
 * memory each refusal takes, since a refusal that comes after the unpacking looks the same.
 */
class CompressedTokenBombTest {

    private static final int UNPACKED = 64 * 1024 * 1024;
    private static final long REFUSAL_LIMIT = 16L * 1024 * 1024;
    private static final String KEY_ID = "test-key-1";
    private static final String SECRET = "test-secret-for-the-compressed-token-checks-only";

    /** Stands in for Apple's key pair. An attacker has the public half only. */
    private final KeyPair appleKeys = Jwts.SIG.RS256.keyPair().build();
    private final byte[] payload = new byte[UNPACKED];

    private JwtService jwtService;
    private AppleIdTokenVerifierService appleVerifier;

    @BeforeEach
    void setUp() throws Exception {
        JwtProperties jwt = new JwtProperties();
        jwt.setSecret(SECRET);
        jwt.setIssuer("https://app.example.test");
        jwt.setAudience("fynora-api");
        jwt.setExpirationMs(900_000);
        jwtService = new JwtService(jwt);

        Jwk jwk = mock(Jwk.class);
        when(jwk.getPublicKey()).thenReturn(appleKeys.getPublic());
        JwkProvider provider = mock(JwkProvider.class);
        when(provider.get(any())).thenReturn(jwk);
        AppleLoginProperties apple = new AppleLoginProperties();
        apple.setClientIds(List.of("com.fynora.app"));
        appleVerifier = new AppleIdTokenVerifierService(provider, apple);
    }

    @Test
    void theTokenReallyUnpacksForAParserThatHoldsThePrivateKey() {
        String token = encryptedToApple();
        assertThat(token.length()).isLessThan(200_000);

        long used = allocatedBy(() -> Jwts.parser().decryptWith(appleKeys.getPrivate()).build()
                .parseEncryptedContent(token));

        assertThat(used).isGreaterThan(UNPACKED);
    }

    @Test
    void neitherParserUnpacksATokenAStrangerMade() {
        SecretKey strangersSecret = Jwts.SIG.HS256.key().build();
        KeyPair strangersKeys = Jwts.SIG.RS256.keyPair().build();
        Map<String, String> tokens = new LinkedHashMap<>();
        tokens.put("encrypted to the public key", encryptedToApple());
        tokens.put("encrypted with a stranger's secret", Jwts.builder().header().keyId(KEY_ID).and()
                .content(payload).compressWith(Jwts.ZIP.GZIP)
                .encryptWith(Jwts.ENC.A256GCM.key().build(), Jwts.ENC.A256GCM).compact());
        tokens.put("signed with a stranger's secret", Jwts.builder().header().keyId(KEY_ID).and()
                .content(payload).compressWith(Jwts.ZIP.DEF).signWith(strangersSecret).compact());
        tokens.put("signed with a stranger's private key", Jwts.builder().header().keyId(KEY_ID).and()
                .content(payload).compressWith(Jwts.ZIP.DEF).signWith(strangersKeys.getPrivate()).compact());
        tokens.put("not signed", Jwts.builder().header().keyId(KEY_ID).and()
                .content(payload).compressWith(Jwts.ZIP.DEF).compact());

        tokens.forEach((kind, token) -> {
            assertThat(allocatedBy(() -> assertThat(jwtService.sessionOfSignedToken(token)).isEmpty()))
                    .as("our own tokens, " + kind).isLessThan(REFUSAL_LIMIT);
            assertThat(allocatedBy(() -> {
                assertThat(jwtService.isTokenValid(token)).isFalse();
                assertThatThrownBy(() -> jwtService.extractUserId(token)).isInstanceOf(RuntimeException.class);
            }))
                    .as("a signed-in request, " + kind).isLessThan(REFUSAL_LIMIT);
            assertThat(allocatedBy(() -> assertThatThrownBy(() -> appleVerifier.verify(token))
                    .isInstanceOf(RuntimeException.class)))
                    .as("Sign in with Apple, " + kind).isLessThan(REFUSAL_LIMIT);
        });
    }

    private String encryptedToApple() {
        return Jwts.builder().header().keyId(KEY_ID).and()
                .content(payload).compressWith(Jwts.ZIP.DEF)
                .encryptWith(appleKeys.getPublic(), Jwts.KEY.RSA_OAEP_256, Jwts.ENC.A256GCM).compact();
    }

    private static long allocatedBy(Runnable work) {
        var threads = (com.sun.management.ThreadMXBean) ManagementFactory.getThreadMXBean();
        long before = threads.getCurrentThreadAllocatedBytes();
        work.run();
        return threads.getCurrentThreadAllocatedBytes() - before;
    }
}
