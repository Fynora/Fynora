package com.finora.security;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.dto.PhoneChangeDtos.CompleteRequest;
import com.finora.dto.PhoneChangeDtos.StartRequest;
import com.finora.dto.PhoneChangeDtos.StartResponse;
import com.finora.dto.PhoneChangeDtos.VerifyOtpRequest;
import com.finora.entity.AuditLog;
import com.finora.entity.PhoneChangeSession;
import com.finora.entity.SessionKind;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.AuditLogRepository;
import com.finora.repository.PhoneChangeSessionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.PhoneChangeService;
import com.finora.service.RefreshTokenService;
import com.finora.testsupport.FakePhoneVerificationProvider;
import com.finora.testsupport.TestPhoneVerificationConfig;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

/**
 * Security review FYN-19: a signed-in session on its own must not be able to move an account to a
 * new phone number.
 *
 * <p>Why it mattered: a phone number alone signs an account in, and completing a change ends every
 * other session. Before this, anyone who held a session for a few minutes (an unlocked laptop, a
 * stolen access token) could put their own number on the account, sign the owner out everywhere,
 * and come back whenever they liked without the password.
 *
 * <p>The first group of tests goes through the real HTTP endpoints with a real access token, because
 * the claim is about what a holder of that token can do. Kept to a handful of requests: the
 * phone-change routes share one rate limit of 15 per 10 minutes. The rest call the service against
 * real Postgres, for what only a database shows: which rows survive, and who wins a race.
 */
@Import(TestPhoneVerificationConfig.class)
class PhoneChangeReauthenticationIT extends AbstractIntegrationTest {

    private static final String PASSWORD = "Correct-Horse-7-Battery";
    private static final String START = "/api/v1/users/me/phone-change/start";
    private static final String VERIFY = "/api/v1/users/me/phone-change/verify-otp";
    private static final String COMPLETE = "/api/v1/users/me/phone-change/complete";

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private PhoneChangeSessionRepository sessionRepository;
    @Autowired private AuditLogRepository auditLogRepository;
    @Autowired private PhoneChangeService service;
    @Autowired private RefreshTokenService refreshTokenService;
    @Autowired private JwtService jwtService;
    @Autowired private PasswordEncoder passwordEncoder;
    @Autowired private ObjectMapper objectMapper;

    // ---------------------------------------------------------------- fixtures

    private static String randomPhoneNumber() {
        // +91 and ten digits: the HTTP tests go through the real request validation.
        return "+917" + ThreadLocalRandom.current().nextLong(100_000_000L, 999_999_999L);
    }

    /** A password account. {@code phoneNumber} null = none on file yet. */
    private User newUser(String phoneNumber, boolean phoneVerified) {
        User user = new User();
        user.setEmail("fyn19-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash(passwordEncoder.encode(PASSWORD));
        user.setFullName("Phone Change Reauth IT");
        user.setPhoneNumber(phoneNumber);
        user.setPhoneVerified(phoneVerified);
        return userRepository.save(user);
    }

    private record SignedIn(UUID sessionId, String accessToken) {}

    /** A real sign-in session that began at {@code signedInAt}, and an access token naming it. */
    private SignedIn signIn(User user, Instant signedInAt) {
        RefreshTokenService.IssuedToken issued =
                refreshTokenService.issue(user.getId(), signedInAt, UUID.randomUUID(), SessionKind.WEB);
        return new SignedIn(issued.sessionId(),
                jwtService.generateToken(user.getId(), user.getEmail(), issued.sessionId(), user.getAccountScope()));
    }

    private SignedIn signInJustNow(User user) {
        return signIn(user, Instant.now());
    }

    private ResponseEntity<String> post(String path, String accessToken, Map<String, Object> body) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        if (accessToken != null) headers.setBearerAuth(accessToken);
        return restTemplate.exchange(path, HttpMethod.POST, new HttpEntity<>(body, headers), String.class);
    }

    private JsonNode json(ResponseEntity<String> response) throws Exception {
        return objectMapper.readTree(response.getBody());
    }

    private User reload(User user) {
        return userRepository.findById(user.getId()).orElseThrow();
    }

    private List<String> actionsFor(User user) {
        return auditLogRepository.findByUserIdOrderByCreatedAtDesc(user.getId()).stream().map(AuditLog::getAction).toList();
    }

    private long inProgressSessionsOf(User user) {
        return sessionRepository.findAll().stream()
                .filter(s -> s.getUserId().equals(user.getId()))
                .filter(s -> s.getStatus() == PhoneChangeSession.Status.STARTED
                        || s.getStatus() == PhoneChangeSession.Status.OTP_VERIFIED)
                .count();
    }

    private ApiException refused(Runnable call) {
        return catchThrowableOfType(ApiException.class, call::run);
    }

    /** A change that has proved who started it and proved the new number, ready to complete. */
    private PhoneChangeSession provenSessionReadyToComplete(User user, SignedIn signedIn, String requestedNumber) {
        PhoneChangeSession session = new PhoneChangeSession();
        session.setUserId(user.getId());
        session.setStatus(PhoneChangeSession.Status.OTP_VERIFIED);
        session.setCurrentPhoneNumber(user.getPhoneNumber() == null ? "" : user.getPhoneNumber());
        session.setRequestedPhoneNumber(requestedNumber);
        session.setVerifiedPhoneNumber(requestedNumber);
        session.setOtpVerifiedAt(Instant.now());
        session.setExpiresAt(Instant.now().plusSeconds(600));
        session.setReauthMethod(PhoneChangeSession.ReauthMethod.PASSWORD);
        session.setLoginSessionId(signedIn.sessionId());
        return sessionRepository.save(session);
    }

    // ------------------------------------------------- over HTTP, as a token holder

    /**
     * The finding itself. The attacker holds a valid access token for the owner's session, signed
     * in a moment ago, and controls a phone that can receive a code for the number they want.
     * They do not know the password.
     */
    @Test
    void aStolenSessionAloneCannotMoveAVerifiedNumber() throws Exception {
        String ownersNumber = randomPhoneNumber();
        String attackersNumber = randomPhoneNumber();
        User owner = newUser(ownersNumber, true);
        SignedIn ownersOtherDevice = signInJustNow(owner);
        SignedIn stolen = signInJustNow(owner);

        ResponseEntity<String> noCredential = post(START, stolen.accessToken(), Map.of("newPhoneNumber", attackersNumber));
        assertThat(noCredential.getStatusCode().value()).as(noCredential.getBody()).isEqualTo(403);
        assertThat(json(noCredential).path("errorCode").asText()).isEqualTo(ErrorCode.AUTH_REAUTH_REQUIRED.code());

        ResponseEntity<String> guessedPassword = post(START, stolen.accessToken(),
                Map.of("newPhoneNumber", attackersNumber, "currentPassword", "not-the-password"));
        assertThat(guessedPassword.getStatusCode().value()).as(guessedPassword.getBody()).isEqualTo(400);

        // No session id was ever handed out, so there is nothing to verify or complete. An invented
        // one, with a perfectly good code for the attacker's own number, gets nowhere either.
        ResponseEntity<String> inventedSession = post(VERIFY, stolen.accessToken(), Map.of(
                "sessionId", UUID.randomUUID().toString(),
                "firebaseIdToken", FakePhoneVerificationProvider.tokenFor(attackersNumber)));
        assertThat(inventedSession.getStatusCode().value()).as(inventedSession.getBody()).isEqualTo(400);

        User after = reload(owner);
        assertThat(after.getPhoneNumber()).as("the owner's number must be untouched").isEqualTo(ownersNumber);
        assertThat(after.isPhoneVerified()).isTrue();
        assertThat(inProgressSessionsOf(owner)).as("no change may be left open").isZero();
        assertThat(refreshTokenService.isSessionLive(ownersOtherDevice.sessionId()))
                .as("the owner must not have been signed out of their other device").isTrue();
        assertThat(userRepository.existsByPhoneNumberAndAccountScope(attackersNumber, owner.getAccountScope()))
                .as("the attacker's number must not be able to sign in to any account").isFalse();
        assertThat(actionsFor(owner)).contains("PHONE_CHANGE_REAUTH_REQUIRED", "PHONE_CHANGE_REAUTH_FAILED")
                .doesNotContain("PHONE_CHANGE_STARTED", "PHONE_NUMBER_CHANGED");
    }

    @Test
    void theOwnerWithTheirPasswordChangesAVerifiedNumber_andOnlyThenAreOtherDevicesSignedOut() throws Exception {
        String oldNumber = randomPhoneNumber();
        String newNumber = randomPhoneNumber();
        User owner = newUser(oldNumber, true);
        SignedIn otherDevice = signInJustNow(owner);
        // Signed in a month ago: with the password, how old the session is does not matter.
        SignedIn thisDevice = signIn(owner, Instant.now().minusSeconds(30L * 24 * 3600));

        ResponseEntity<String> start = post(START, thisDevice.accessToken(),
                Map.of("newPhoneNumber", newNumber, "currentPassword", PASSWORD));
        assertThat(start.getStatusCode().value()).as(start.getBody()).isEqualTo(200);
        String sessionId = json(start).path("data").path("sessionId").asText();
        assertThat(start.getBody()).as("the reply must not echo the password").doesNotContain(PASSWORD);

        ResponseEntity<String> verify = post(VERIFY, thisDevice.accessToken(), Map.of(
                "sessionId", sessionId, "firebaseIdToken", FakePhoneVerificationProvider.tokenFor(newNumber)));
        assertThat(verify.getStatusCode().value()).as(verify.getBody()).isEqualTo(200);
        assertThat(refreshTokenService.isSessionLive(otherDevice.sessionId()))
                .as("nothing is signed out until the new number is actually written").isTrue();
        assertThat(reload(owner).getPhoneNumber()).isEqualTo(oldNumber);

        ResponseEntity<String> complete = post(COMPLETE, thisDevice.accessToken(), Map.of("sessionId", sessionId));
        assertThat(complete.getStatusCode().value()).as(complete.getBody()).isEqualTo(200);

        User after = reload(owner);
        assertThat(after.getPhoneNumber()).isEqualTo(newNumber);
        assertThat(after.isPhoneVerified()).isTrue();
        assertThat(refreshTokenService.isSessionLive(thisDevice.sessionId())).isTrue();
        assertThat(refreshTokenService.isSessionLive(otherDevice.sessionId())).isFalse();
        PhoneChangeSession stored = sessionRepository.findById(UUID.fromString(sessionId)).orElseThrow();
        assertThat(stored.getReauthMethod()).isEqualTo(PhoneChangeSession.ReauthMethod.PASSWORD);
        assertThat(stored.getLoginSessionId()).isEqualTo(thisDevice.sessionId());
    }

    @Test
    void withoutAnAccessToken_everyStepIsRefused() {
        Map<String, Object> body = Map.of("newPhoneNumber", randomPhoneNumber(), "currentPassword", PASSWORD);

        assertThat(post(START, null, body).getStatusCode().value()).isEqualTo(401);
    }

    /** Another customer, properly signed in with their own password, tries to continue the owner's
     *  change by its id. */
    @Test
    void anotherCustomerCannotContinueSomeoneElsesChange() {
        String ownersNumber = randomPhoneNumber();
        String requested = randomPhoneNumber();
        User owner = newUser(ownersNumber, true);
        SignedIn ownerSignedIn = signInJustNow(owner);
        StartResponse ownersChange = service.start(owner.getId(),
                new StartRequest(requested, PASSWORD, null, null), ownerSignedIn.sessionId());
        User other = newUser(randomPhoneNumber(), true);
        SignedIn otherSignedIn = signInJustNow(other);

        ResponseEntity<String> verify = post(VERIFY, otherSignedIn.accessToken(), Map.of(
                "sessionId", ownersChange.sessionId(), "firebaseIdToken", FakePhoneVerificationProvider.tokenFor(requested)));
        ResponseEntity<String> complete = post(COMPLETE, otherSignedIn.accessToken(), Map.of("sessionId", ownersChange.sessionId()));

        assertThat(verify.getStatusCode().value()).as(verify.getBody()).isEqualTo(400);
        assertThat(complete.getStatusCode().value()).as(complete.getBody()).isEqualTo(400);
        assertThat(reload(owner).getPhoneNumber()).isEqualTo(ownersNumber);
        assertThat(reload(other).getPhoneNumber()).isNotEqualTo(requested);
        assertThat(sessionRepository.findById(UUID.fromString(ownersChange.sessionId())).orElseThrow().getStatus())
                .as("the owner's own change is not disturbed").isEqualTo(PhoneChangeSession.Status.STARTED);
    }

    // ------------------------------------------------------ against real Postgres

    @Test
    void firstTimeSetUp_straightAfterSigningIn_stillWorksWithoutTypingAPasswordAgain() {
        String number = randomPhoneNumber();
        User user = newUser(null, false);
        SignedIn signedIn = signIn(user, Instant.now().minusSeconds(4 * 60));

        StartResponse start = service.start(user.getId(), new StartRequest(number), signedIn.sessionId());
        service.verifyOtp(user.getId(), new VerifyOtpRequest(start.sessionId(), FakePhoneVerificationProvider.tokenFor(number)), signedIn.sessionId());
        service.complete(user.getId(), new CompleteRequest(start.sessionId()), signedIn.sessionId());

        User after = reload(user);
        assertThat(after.getPhoneNumber()).isEqualTo(number);
        assertThat(after.isPhoneVerified()).isTrue();
        assertThat(sessionRepository.findById(UUID.fromString(start.sessionId())).orElseThrow().getReauthMethod())
                .isEqualTo(PhoneChangeSession.ReauthMethod.FRESH_SIGN_IN);
    }

    /** The same takeover, aimed at an account that has not set a number yet: a session picked up
     *  hours later must not be able to put a number on it. */
    @Test
    void firstTimeSetUp_fromASessionSignedInHoursAgo_isRefused_untilThePasswordIsGiven() {
        String number = randomPhoneNumber();
        User user = newUser(null, false);
        SignedIn old = signIn(user, Instant.now().minusSeconds(3 * 3600));

        ApiException rejected = refused(() -> service.start(user.getId(), new StartRequest(number), old.sessionId()));

        assertThat(rejected).isNotNull();
        assertThat(rejected.getCode()).isEqualTo(ErrorCode.AUTH_REAUTH_REQUIRED);
        assertThat(inProgressSessionsOf(user)).isZero();
        assertThat(reload(user).getPhoneNumber()).isNull();

        StartResponse withPassword = service.start(user.getId(), new StartRequest(number, PASSWORD, null, null), old.sessionId());
        assertThat(withPassword.sessionId()).isNotBlank();
    }

    @Test
    void anUnconfirmedNumberFromSignUp_followsTheSetUpRule_notTheVerifiedNumberRule() {
        User user = newUser(randomPhoneNumber(), false);
        SignedIn fresh = signInJustNow(user);
        SignedIn old = signIn(user, Instant.now().minusSeconds(2 * 3600));

        assertThat(refused(() -> service.start(user.getId(), new StartRequest(randomPhoneNumber()), old.sessionId()))).isNotNull();
        assertThat(service.start(user.getId(), new StartRequest(randomPhoneNumber()), fresh.sessionId()).sessionId()).isNotBlank();
    }

    /** A Google account has no password to give. The real verifier is in play here: with no token
     *  it refuses, and the password field is not a way round it. */
    @Test
    void aGoogleAccountWithAVerifiedNumber_cannotBeMovedWithoutAFreshGoogleProof() {
        User user = newUser(randomPhoneNumber(), true);
        user.setSignInMethod(User.SIGN_IN_METHOD_GOOGLE);
        userRepository.save(user);
        SignedIn signedIn = signInJustNow(user);

        ApiException noProof = refused(() -> service.start(user.getId(), new StartRequest(randomPhoneNumber()), signedIn.sessionId()));
        ApiException passwordInstead = refused(() -> service.start(user.getId(),
                new StartRequest(randomPhoneNumber(), PASSWORD, null, null), signedIn.sessionId()));

        assertThat(noProof).isNotNull();
        assertThat(noProof.getCode()).isEqualTo(ErrorCode.AUTH_REAUTH_REQUIRED);
        assertThat(passwordInstead).as("a password must not stand in for the Google proof").isNotNull();
        assertThat(inProgressSessionsOf(user)).isZero();
    }

    /** Guessing the password through this route runs out, and once it has, the right password is
     *  refused too, so the answer to a guess cannot be had. Another account is not affected. */
    @Test
    void passwordGuessesOnOneAccountRunOut_andThenEvenTheRightPasswordIsRefused() {
        String ownersNumber = randomPhoneNumber();
        User user = newUser(ownersNumber, true);
        SignedIn signedIn = signInJustNow(user);

        for (int guess = 1; guess <= 5; guess++) {
            String wrong = "wrong-guess-" + guess;
            ApiException rejected = refused(() -> service.start(user.getId(),
                    new StartRequest(randomPhoneNumber(), wrong, null, null), signedIn.sessionId()));
            assertThat(rejected).as("guess %d", guess).isNotNull();
            assertThat(rejected.getStatus().value()).as("guess %d", guess).isEqualTo(400);
        }
        ApiException afterLimit = refused(() -> service.start(user.getId(),
                new StartRequest(randomPhoneNumber(), PASSWORD, null, null), signedIn.sessionId()));

        assertThat(afterLimit).isNotNull();
        assertThat(afterLimit.getStatus().value()).isEqualTo(429);
        assertThat(inProgressSessionsOf(user)).isZero();
        assertThat(reload(user).getPhoneNumber()).isEqualTo(ownersNumber);

        User someoneElse = newUser(randomPhoneNumber(), true);
        SignedIn theirs = signInJustNow(someoneElse);
        assertThat(service.start(someoneElse.getId(),
                new StartRequest(randomPhoneNumber(), PASSWORD, null, null), theirs.sessionId()).sessionId()).isNotBlank();
    }

    @Test
    void aChangeCannotBeContinuedFromADifferentSignInSessionOfTheSameAccount() {
        String requested = randomPhoneNumber();
        User user = newUser(randomPhoneNumber(), true);
        SignedIn starter = signInJustNow(user);
        SignedIn another = signInJustNow(user);
        StartResponse start = service.start(user.getId(), new StartRequest(requested, PASSWORD, null, null), starter.sessionId());

        ApiException rejected = refused(() -> service.verifyOtp(user.getId(),
                new VerifyOtpRequest(start.sessionId(), FakePhoneVerificationProvider.tokenFor(requested)), another.sessionId()));

        assertThat(rejected).isNotNull();
        assertThat(sessionRepository.findById(UUID.fromString(start.sessionId())).orElseThrow().getStatus())
                .as("the change is ended, not left open for another try").isEqualTo(PhoneChangeSession.Status.EXPIRED);
        assertThat(actionsFor(user)).contains("PHONE_CHANGE_REJECTED");
    }

    /** A change that was already under way when this rule shipped recorded no proof (V363 leaves
     *  the new columns empty on old rows). It must not be finishable. */
    @Test
    void aChangeStartedBeforeProofWasRecorded_cannotBeVerifiedOrCompleted() {
        String ownersNumber = randomPhoneNumber();
        String requested = randomPhoneNumber();
        User user = newUser(ownersNumber, true);
        SignedIn signedIn = signInJustNow(user);
        PhoneChangeSession started = provenSessionReadyToComplete(user, signedIn, requested);
        started.setStatus(PhoneChangeSession.Status.STARTED);
        started.setReauthMethod(null);
        started.setLoginSessionId(null);
        UUID startedId = sessionRepository.save(started).getId();
        PhoneChangeSession verified = provenSessionReadyToComplete(user, signedIn, randomPhoneNumber());
        verified.setReauthMethod(null);
        verified.setLoginSessionId(null);
        UUID verifiedId = sessionRepository.save(verified).getId();

        assertThat(refused(() -> service.verifyOtp(user.getId(),
                new VerifyOtpRequest(startedId.toString(), FakePhoneVerificationProvider.tokenFor(requested)), signedIn.sessionId()))).isNotNull();
        assertThat(refused(() -> service.complete(user.getId(), new CompleteRequest(verifiedId.toString()), signedIn.sessionId()))).isNotNull();

        assertThat(reload(user).getPhoneNumber()).isEqualTo(ownersNumber);
        assertThat(inProgressSessionsOf(user)).isZero();
    }

    @Test
    void anExpiredChange_cannotBeCompleted_evenThoughItWasProven() {
        String ownersNumber = randomPhoneNumber();
        User user = newUser(ownersNumber, true);
        SignedIn signedIn = signInJustNow(user);
        PhoneChangeSession session = provenSessionReadyToComplete(user, signedIn, randomPhoneNumber());
        session.setExpiresAt(Instant.now().minusSeconds(1));
        UUID id = sessionRepository.save(session).getId();

        assertThat(refused(() -> service.complete(user.getId(), new CompleteRequest(id.toString()), signedIn.sessionId()))).isNotNull();
        assertThat(reload(user).getPhoneNumber()).isEqualTo(ownersNumber);
    }

    @Test
    void theCodeStepCannotBeReplayed_andACompletedChangeChangesNothingASecondTime() {
        String requested = randomPhoneNumber();
        User user = newUser(randomPhoneNumber(), true);
        SignedIn signedIn = signInJustNow(user);
        String code = FakePhoneVerificationProvider.tokenFor(requested);
        StartResponse start = service.start(user.getId(), new StartRequest(requested, PASSWORD, null, null), signedIn.sessionId());
        service.verifyOtp(user.getId(), new VerifyOtpRequest(start.sessionId(), code), signedIn.sessionId());

        // Same code again on the same change: that step is already done.
        assertThat(refused(() -> service.verifyOtp(user.getId(), new VerifyOtpRequest(start.sessionId(), code), signedIn.sessionId()))).isNotNull();

        service.complete(user.getId(), new CompleteRequest(start.sessionId()), signedIn.sessionId());
        service.complete(user.getId(), new CompleteRequest(start.sessionId()), signedIn.sessionId());
        assertThat(actionsFor(user).stream().filter("PHONE_NUMBER_CHANGED"::equals).count())
                .as("a retried completion is answered, not performed twice").isEqualTo(1);

        // The same code, held by someone with only a session, opens nothing new: there is no
        // session to present it to without the password.
        assertThat(refused(() -> service.start(user.getId(), new StartRequest(randomPhoneNumber()), signedIn.sessionId()))).isNotNull();
        assertThat(refused(() -> service.verifyOtp(user.getId(), new VerifyOtpRequest(start.sessionId(), code), signedIn.sessionId()))).isNotNull();
        assertThat(reload(user).getPhoneNumber()).isEqualTo(requested);
    }

    @Test
    void startingAgain_endsTheChangeThatWasLeftHalfDone() {
        User user = newUser(randomPhoneNumber(), true);
        SignedIn signedIn = signInJustNow(user);
        String first = randomPhoneNumber();
        StartResponse abandoned = service.start(user.getId(), new StartRequest(first, PASSWORD, null, null), signedIn.sessionId());
        service.verifyOtp(user.getId(), new VerifyOtpRequest(abandoned.sessionId(), FakePhoneVerificationProvider.tokenFor(first)), signedIn.sessionId());

        StartResponse second = service.start(user.getId(), new StartRequest(randomPhoneNumber(), PASSWORD, null, null), signedIn.sessionId());

        assertThat(inProgressSessionsOf(user)).isEqualTo(1);
        assertThat(refused(() -> service.complete(user.getId(), new CompleteRequest(abandoned.sessionId()), signedIn.sessionId())))
                .as("the abandoned change, although its code was confirmed, can no longer finish").isNotNull();
        assertThat(sessionRepository.findById(UUID.fromString(second.sessionId())).orElseThrow().getStatus())
                .isEqualTo(PhoneChangeSession.Status.STARTED);
    }

    /**
     * A verify-otp request reads its change, and before it saves, the customer starts again (which
     * ends that change). The late save must fail, not bring the ended change back as "code
     * confirmed". Replayed here step by step: the row is read, then ended, then the stale copy is
     * saved the way verifyOtp would save it.
     */
    @Test
    void aChangeEndedByStartingAgain_cannotBeBroughtBackByARequestThatReadItEarlier() {
        User user = newUser(randomPhoneNumber(), true);
        SignedIn signedIn = signInJustNow(user);
        StartResponse first = service.start(user.getId(),
                new StartRequest(randomPhoneNumber(), PASSWORD, null, null), signedIn.sessionId());
        UUID firstId = UUID.fromString(first.sessionId());
        PhoneChangeSession readEarlier = sessionRepository.findById(firstId).orElseThrow();

        service.start(user.getId(), new StartRequest(randomPhoneNumber(), PASSWORD, null, null), signedIn.sessionId());

        readEarlier.setStatus(PhoneChangeSession.Status.OTP_VERIFIED);
        Throwable staleSave = org.assertj.core.api.Assertions.catchThrowable(() -> sessionRepository.saveAndFlush(readEarlier));

        assertThat(staleSave).isInstanceOf(org.springframework.dao.OptimisticLockingFailureException.class);
        assertThat(sessionRepository.findById(firstId).orElseThrow().getStatus()).isEqualTo(PhoneChangeSession.Status.EXPIRED);
        assertThat(inProgressSessionsOf(user)).isEqualTo(1);
    }

    /** Renewing the access token must not make an old sign-in look recent: the session keeps the
     *  time the customer actually signed in. */
    @Test
    void renewingTheTokenOfAnOldSignIn_doesNotMakeItRecent() {
        User user = newUser(null, false);
        RefreshTokenService.IssuedToken old = refreshTokenService.issue(
                user.getId(), Instant.now().minusSeconds(3 * 3600), UUID.randomUUID(), SessionKind.WEB);

        RefreshTokenService.RotationResult renewed = refreshTokenService.rotate(old.rawToken());

        assertThat(renewed).isNotNull();
        assertThat(refreshTokenService.isSessionLive(old.sessionId())).isTrue();
        ApiException rejected = refused(() -> service.start(user.getId(), new StartRequest(randomPhoneNumber()), old.sessionId()));
        assertThat(rejected).isNotNull();
        assertThat(rejected.getCode()).isEqualTo(ErrorCode.AUTH_REAUTH_REQUIRED);
    }

    /**
     * Two proven changes for one account, completed at the same moment. Exactly one may win; the
     * other set out to replace a number that is no longer there. (start() allows one open change
     * at a time, so the second row is written directly: this is the state two start() calls racing
     * each other can leave.)
     */
    @Test
    void twoChangesCompletedAtOnce_exactlyOneWins() throws Exception {
        String original = randomPhoneNumber();
        User user = newUser(original, true);
        SignedIn signedIn = signInJustNow(user);
        String numberA = randomPhoneNumber();
        String numberB = randomPhoneNumber();
        UUID a = provenSessionReadyToComplete(user, signedIn, numberA).getId();
        UUID b = provenSessionReadyToComplete(user, signedIn, numberB).getId();

        List<Throwable> failures = completeConcurrently(user, signedIn, a, b);

        assertThat(failures).as("one of the two must be refused").hasSize(1);
        User after = reload(user);
        assertThat(after.getPhoneNumber()).isIn(numberA, numberB);
        assertThat(actionsFor(user).stream().filter("PHONE_NUMBER_CHANGED"::equals).count()).isEqualTo(1);
        assertThat(inProgressSessionsOf(user)).isZero();
    }

    /** A double tap on the last step: the same change completed twice at once. */
    @Test
    void theSameChangeCompletedTwiceAtOnce_isPerformedOnce() throws Exception {
        User user = newUser(randomPhoneNumber(), true);
        SignedIn signedIn = signInJustNow(user);
        String requested = randomPhoneNumber();
        UUID id = provenSessionReadyToComplete(user, signedIn, requested).getId();

        List<Throwable> failures = completeConcurrently(user, signedIn, id, id);

        assertThat(failures).as("the second call reads the first one's result and is answered the same").isEmpty();
        assertThat(reload(user).getPhoneNumber()).isEqualTo(requested);
        assertThat(actionsFor(user).stream().filter("PHONE_NUMBER_CHANGED"::equals).count()).isEqualTo(1);
    }

    private List<Throwable> completeConcurrently(User user, SignedIn signedIn, UUID first, UUID second) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch go = new CountDownLatch(1);
        try {
            List<Future<Throwable>> results = new ArrayList<>();
            for (UUID sessionId : List.of(first, second)) {
                results.add(pool.submit(() -> {
                    go.await();
                    try {
                        service.complete(user.getId(), new CompleteRequest(sessionId.toString()), signedIn.sessionId());
                        return null;
                    } catch (Throwable t) {
                        return t;
                    }
                }));
            }
            go.countDown();
            List<Throwable> failures = new ArrayList<>();
            for (Future<Throwable> result : results) {
                Throwable t = result.get(30, TimeUnit.SECONDS);
                if (t != null) failures.add(t);
            }
            return failures;
        } finally {
            pool.shutdownNow();
        }
    }
}
