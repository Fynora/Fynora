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
import static org.mockito.Mockito.verify;

/**
 * FYN-09: a phone token proves a phone number only for a short time after its code was entered,
 * and never once Firebase has revoked it or disabled its user.
 */
class FirebasePhoneVerificationProviderTest {

    private static final Instant NOW = Instant.parse("2026-12-10T06:00:00Z");
    private static final String PHONE = "+910000000000";

    private static final String UID = "firebase-user-1";

    private final FirebaseApp app = mock(FirebaseApp.class);
    private final UsedPhoneProofs usedPhoneProofs = mock(UsedPhoneProofs.class);

    private FirebasePhoneVerificationProvider provider(FirebasePhoneVerificationProvider.IdTokenVerifier verifier) {
        return new FirebasePhoneVerificationProvider(Optional.of(app), usedPhoneProofs, verifier,
                Clock.fixed(NOW, ZoneOffset.UTC));
    }

    private static Map<String, Object> claims(Instant codeEnteredAt) {
        Map<String, Object> claims = new HashMap<>();
        claims.put("phone_number", PHONE);
        claims.put("sub", UID);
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
        assertThat(enteredAgo(Duration.ofSeconds(5)).verifyPhone("token").phoneNumber()).isEqualTo(PHONE);
    }

    @Test
    void theRevocationCheckIsAskedOfFirebaseForThisApp() {
        FirebaseApp[] asked = new FirebaseApp[1];
        provider((a, token) -> {
            asked[0] = a;
            return claims(NOW);
        }).verifyPhone("token");
        assertThat(asked[0]).isSameAs(app);
    }

    @Test
    void exactlyTheLimitIsStillAccepted() {
        assertThat(enteredAgo(FirebasePhoneVerificationProvider.MAX_AGE).verifyPhone("token").phoneNumber()).isEqualTo(PHONE);
    }

    @Test
    void oneSecondPastTheLimitIsRefused() {
        FirebasePhoneVerificationProvider provider =
                enteredAgo(FirebasePhoneVerificationProvider.MAX_AGE.plusSeconds(1));
        assertThatThrownBy(() -> provider.verifyPhone("token"))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("verify your phone number again")
                .satisfies(e -> assertThat(((ApiException) e).getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED));
    }

    @Test
    void aTokenStillInsideFirebasesHourButOldIsRefused() {
        // The gap FYN-09 named: Firebase alone accepts this token for another half hour.
        assertRefused(() -> enteredAgo(Duration.ofMinutes(30)).verifyPhone("token"), HttpStatus.UNAUTHORIZED);
    }

    @Test
    void aTokenWithNoSignInTimeIsRefused() {
        assertRefused(() -> provider((a, token) -> claims(null)).verifyPhone("token"), HttpStatus.UNAUTHORIZED);
    }

    @Test
    void firebasesClockSlightlyAheadIsAllowedButFarAheadIsNot() {
        assertThat(enteredAgo(Duration.ofSeconds(-30)).verifyPhone("token").phoneNumber()).isEqualTo(PHONE);
        assertRefused(() -> enteredAgo(Duration.ofMinutes(-2)).verifyPhone("token"), HttpStatus.UNAUTHORIZED);
    }

    @Test
    void aRevokedTokenIsRefused() {
        assertRefused(() -> provider((a, token) -> { throw firebaseSays(AuthErrorCode.REVOKED_ID_TOKEN); })
                .verifyPhone("token"), HttpStatus.UNAUTHORIZED);
    }

    @Test
    void aDisabledUsersTokenIsRefused() {
        assertRefused(() -> provider((a, token) -> { throw firebaseSays(AuthErrorCode.USER_DISABLED); })
                .verifyPhone("token"), HttpStatus.UNAUTHORIZED);
    }

    @Test
    void anExpiredOrInvalidTokenIsRefused() {
        assertRefused(() -> provider((a, token) -> { throw firebaseSays(AuthErrorCode.EXPIRED_ID_TOKEN); })
                .verifyPhone("token"), HttpStatus.UNAUTHORIZED);
        assertRefused(() -> provider((a, token) -> { throw firebaseSays(AuthErrorCode.INVALID_ID_TOKEN); })
                .verifyPhone("token"), HttpStatus.UNAUTHORIZED);
    }

    @Test
    void firebaseUnreachableIsTryAgainNotWrongCode() {
        assertRefused(() -> provider((a, token) -> { throw firebaseSays(AuthErrorCode.CERTIFICATE_FETCH_FAILED); })
                .verifyPhone("token"), HttpStatus.SERVICE_UNAVAILABLE);
        assertRefused(() -> provider((a, token) -> {
            throw new FirebaseAuthException(ErrorCode.UNAVAILABLE, "no answer", null, null, null);
        }).verifyPhone("token"), HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void aTokenWithoutAPhoneNumberIsStillRefused() {
        assertRefused(() -> provider((a, token) -> {
            Map<String, Object> c = claims(NOW);
            c.remove("phone_number");
            return c;
        }).verifyPhone("token"), HttpStatus.UNAUTHORIZED);
    }

    @Test
    void unconfiguredIsStillServiceUnavailable() {
        FirebasePhoneVerificationProvider unconfigured = new FirebasePhoneVerificationProvider(Optional.empty(), usedPhoneProofs);
        assertRefused(() -> unconfigured.verifyPhone("token"), HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void aTokenWithoutAUserIdIsRefused() {
        assertRefused(() -> provider((a, token) -> {
            Map<String, Object> c = claims(NOW);
            c.remove("sub");
            return c;
        }).verifyPhone("token"), HttpStatus.UNAUTHORIZED);
    }

    @Test
    void tokensFromOneCodeEntryShareAProofAndTheNextEntryGetsANewOne() {
        Instant entered = NOW.minusSeconds(60);
        // Two tokens from one code entry (the second, say, refreshed): same user, same auth_time.
        String first = provider((a, token) -> claims(entered)).verifyPhone("first-token").proofKey();
        String refreshed = provider((a, token) -> claims(entered)).verifyPhone("refreshed-token").proofKey();
        String nextEntry = provider((a, token) -> claims(entered.plusSeconds(1))).verifyPhone("next-token").proofKey();
        String otherUser = provider((a, token) -> {
            Map<String, Object> c = claims(entered);
            c.put("sub", "firebase-user-2");
            return c;
        }).verifyPhone("other-token").proofKey();

        assertThat(refreshed).isEqualTo(first);
        assertThat(nextEntry).isNotEqualTo(first);
        assertThat(otherUser).isNotEqualTo(first);
        // Fits the column and carries neither the user id nor the number.
        assertThat(first).hasSize(64).doesNotContain(UID).doesNotContain(PHONE.substring(1));
    }

    @Test
    void spendingGoesToTheUsedProofTable() {
        FirebasePhoneVerificationProvider provider = enteredAgo(Duration.ofSeconds(5));
        PhoneVerificationProvider.VerifiedPhone proof = provider.verifyPhone("token");
        provider.spend(proof);
        verify(usedPhoneProofs).spend(proof.proofKey());
    }
}
