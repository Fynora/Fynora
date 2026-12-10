package com.finora.service;

import com.finora.exception.ApiException;
import com.google.firebase.ErrorCode;
import com.google.firebase.FirebaseApp;
import com.google.firebase.auth.AuthErrorCode;
import com.google.firebase.auth.FirebaseAuthException;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

/**
 * FYN-09: a phone token proves a phone number only for a short time after its code was entered,
 * and never once Firebase has revoked it or disabled its user.
 */
class FirebasePhoneVerificationProviderTest {

    private static final Instant NOW = Instant.parse("2026-12-10T06:00:00Z");
    private static final String PHONE = "+910000000000";

    private final FirebaseApp app = mock(FirebaseApp.class);

    private FirebasePhoneVerificationProvider provider(FirebasePhoneVerificationProvider.IdTokenVerifier verifier) {
        return new FirebasePhoneVerificationProvider(Optional.of(app), verifier, Clock.fixed(NOW, ZoneOffset.UTC));
    }

    private static Map<String, Object> claims(Instant codeEnteredAt) {
        Map<String, Object> claims = new HashMap<>();
        claims.put("phone_number", PHONE);
        if (codeEnteredAt != null) {
            // Firebase sends auth_time as whole seconds; the JSON parser hands it over as a Long.
            claims.put("auth_time", codeEnteredAt.getEpochSecond());
        }
        return claims;
    }

    private FirebasePhoneVerificationProvider enteredAgo(Duration ago) {
        return provider((a, token) -> claims(NOW.minus(ago)));
    }

    private static FirebaseAuthException firebaseSays(AuthErrorCode code) {
        return new FirebaseAuthException(ErrorCode.UNAUTHENTICATED, "refused", null, null, code);
    }

    private static void assertRefused(Runnable call, HttpStatus status) {
        assertThatThrownBy(call::run).isInstanceOf(ApiException.class)
                .satisfies(e -> assertThat(((ApiException) e).getStatus()).isEqualTo(status));
    }

    @Test
    void aTokenWhoseCodeWasJustEnteredProvesItsNumber() {
        assertThat(enteredAgo(Duration.ofSeconds(5)).verifyAndGetPhoneNumber("token")).isEqualTo(PHONE);
    }

    @Test
    void theRevocationCheckIsAskedOfFirebaseForThisApp() {
        FirebaseApp[] asked = new FirebaseApp[1];
        provider((a, token) -> {
            asked[0] = a;
            return claims(NOW);
        }).verifyAndGetPhoneNumber("token");
        assertThat(asked[0]).isSameAs(app);
    }

    @Test
    void exactlyTheLimitIsStillAccepted() {
        assertThat(enteredAgo(FirebasePhoneVerificationProvider.MAX_AGE).verifyAndGetPhoneNumber("token")).isEqualTo(PHONE);
    }

    @Test
    void oneSecondPastTheLimitIsRefused() {
        FirebasePhoneVerificationProvider provider =
                enteredAgo(FirebasePhoneVerificationProvider.MAX_AGE.plusSeconds(1));
        assertThatThrownBy(() -> provider.verifyAndGetPhoneNumber("token"))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("verify your phone number again")
                .satisfies(e -> assertThat(((ApiException) e).getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED));
    }

    @Test
    void aTokenStillInsideFirebasesHourButOldIsRefused() {
        // The gap FYN-09 named: Firebase alone accepts this token for another half hour.
        assertRefused(() -> enteredAgo(Duration.ofMinutes(30)).verifyAndGetPhoneNumber("token"), HttpStatus.UNAUTHORIZED);
    }

    @Test
    void aTokenWithNoSignInTimeIsRefused() {
        assertRefused(() -> provider((a, token) -> claims(null)).verifyAndGetPhoneNumber("token"), HttpStatus.UNAUTHORIZED);
    }

    @Test
    void firebasesClockSlightlyAheadIsAllowedButFarAheadIsNot() {
        assertThat(enteredAgo(Duration.ofSeconds(-30)).verifyAndGetPhoneNumber("token")).isEqualTo(PHONE);
        assertRefused(() -> enteredAgo(Duration.ofMinutes(-2)).verifyAndGetPhoneNumber("token"), HttpStatus.UNAUTHORIZED);
    }

    @Test
    void aRevokedTokenIsRefused() {
        assertRefused(() -> provider((a, token) -> { throw firebaseSays(AuthErrorCode.REVOKED_ID_TOKEN); })
                .verifyAndGetPhoneNumber("token"), HttpStatus.UNAUTHORIZED);
    }

    @Test
    void aDisabledUsersTokenIsRefused() {
        assertRefused(() -> provider((a, token) -> { throw firebaseSays(AuthErrorCode.USER_DISABLED); })
                .verifyAndGetPhoneNumber("token"), HttpStatus.UNAUTHORIZED);
    }

    @Test
    void anExpiredOrInvalidTokenIsRefused() {
        assertRefused(() -> provider((a, token) -> { throw firebaseSays(AuthErrorCode.EXPIRED_ID_TOKEN); })
                .verifyAndGetPhoneNumber("token"), HttpStatus.UNAUTHORIZED);
        assertRefused(() -> provider((a, token) -> { throw firebaseSays(AuthErrorCode.INVALID_ID_TOKEN); })
                .verifyAndGetPhoneNumber("token"), HttpStatus.UNAUTHORIZED);
    }

    @Test
    void firebaseUnreachableIsTryAgainNotWrongCode() {
        assertRefused(() -> provider((a, token) -> { throw firebaseSays(AuthErrorCode.CERTIFICATE_FETCH_FAILED); })
                .verifyAndGetPhoneNumber("token"), HttpStatus.SERVICE_UNAVAILABLE);
        assertRefused(() -> provider((a, token) -> {
            throw new FirebaseAuthException(ErrorCode.UNAVAILABLE, "no answer", null, null, null);
        }).verifyAndGetPhoneNumber("token"), HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void aTokenWithoutAPhoneNumberIsStillRefused() {
        assertRefused(() -> provider((a, token) -> {
            Map<String, Object> c = claims(NOW);
            c.remove("phone_number");
            return c;
        }).verifyAndGetPhoneNumber("token"), HttpStatus.UNAUTHORIZED);
    }

    @Test
    void unconfiguredIsStillServiceUnavailable() {
        FirebasePhoneVerificationProvider unconfigured = new FirebasePhoneVerificationProvider(Optional.empty());
        assertRefused(() -> unconfigured.verifyAndGetPhoneNumber("token"), HttpStatus.SERVICE_UNAVAILABLE);
    }
}
