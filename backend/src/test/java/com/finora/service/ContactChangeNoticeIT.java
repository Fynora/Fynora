package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.AdminDtos.AdminUpdateUserRequest;
import com.finora.entity.AuditLog;
import com.finora.entity.EmailChangeSession;
import com.finora.entity.PhoneChangeSession;
import com.finora.entity.User;
import com.finora.repository.AuditLogRepository;
import com.finora.repository.EmailChangeSessionRepository;
import com.finora.repository.PhoneChangeSessionRepository;
import com.finora.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * FYN-20 against a real Postgres: a notice is attempted once a contact-detail change has really
 * committed, its outcome is written where an operator can find it, and a change that rolls back
 * tells nobody.
 *
 * <p>{@link ContactChangeNotifierTest} covers who is told and with what words, against mocks. What
 * a mock cannot show is the part that has gone wrong in this codebase before: an audit row written
 * from inside {@code afterCommit()} with a plain {@code record()} is silently lost (see
 * {@code AuditService.recordEvenOnRollback}). So each test here reads the row back.
 *
 * <p>No email or SMS provider is configured in this suite, so every send is the no-op provider's
 * and is recorded with {@code success=false}. That is the expected value here; what is being proved
 * is that the attempt happened and was recorded, or did not happen at all.
 */
class ContactChangeNoticeIT extends AbstractIntegrationTest {

    @Autowired private UserRepository userRepository;
    @Autowired private EmailChangeSessionRepository emailSessionRepository;
    @Autowired private PhoneChangeSessionRepository phoneSessionRepository;
    @Autowired private AuditLogRepository auditLogRepository;
    @Autowired private EmailChangeService emailChangeService;
    @Autowired private PhoneChangeService phoneChangeService;
    @Autowired private AdminUserService adminUserService;
    @Autowired private PlatformTransactionManager transactionManager;

    private static String randomPhoneNumber() {
        return "+917" + ThreadLocalRandom.current().nextLong(100_000_000L, 999_999_999L);
    }

    private static String randomEmail() {
        return "fyn20-" + UUID.randomUUID() + "@example.com";
    }

    private User newUser(String phoneNumber, boolean phoneVerified) {
        User user = new User();
        user.setEmail(randomEmail());
        user.setPasswordHash("irrelevant-hash");
        user.setFullName("Contact Change Test User");
        user.setPhoneNumber(phoneNumber);
        user.setPhoneVerified(phoneVerified);
        return userRepository.save(user);
    }

    private UUID verifiedEmailSession(UUID userId, String currentEmail, String requestedEmail) {
        EmailChangeSession session = new EmailChangeSession();
        session.setUserId(userId);
        session.setStatus(EmailChangeSession.Status.EMAIL_VERIFIED);
        session.setCurrentEmail(currentEmail);
        session.setRequestedEmail(requestedEmail);
        session.setVerificationTokenHash("irrelevant-hash");
        session.setEmailVerifiedAt(Instant.now());
        session.setExpiresAt(Instant.now().plusSeconds(600));
        return emailSessionRepository.save(session).getId();
    }

    private UUID verifiedPhoneSession(User user, String requestedNumber, UUID loginSessionId) {
        PhoneChangeSession session = new PhoneChangeSession();
        session.setUserId(user.getId());
        session.setStatus(PhoneChangeSession.Status.OTP_VERIFIED);
        // An empty value is what start() stores for an account with no number yet.
        session.setCurrentPhoneNumber(user.getPhoneNumber() == null ? "" : user.getPhoneNumber());
        session.setRequestedPhoneNumber(requestedNumber);
        session.setOtpVerifiedAt(Instant.now());
        session.setExpiresAt(Instant.now().plusSeconds(600));
        session.setReauthMethod(PhoneChangeSession.ReauthMethod.PASSWORD);
        session.setLoginSessionId(loginSessionId);
        return phoneSessionRepository.save(session).getId();
    }

    @Test
    void emailChange_onceCommitted_recordsTheNoticeToTheOldAddress() {
        User user = newUser(null, false);
        UUID sessionId = verifiedEmailSession(user.getId(), user.getEmail(), randomEmail());

        emailChangeService.complete(user.getId(),
                new com.finora.dto.EmailChangeDtos.CompleteRequest(sessionId.toString()), UUID.randomUUID());

        assertThat(sendsOfType(user.getId(), "EMAIL_SENT", "email_address_changed")).hasSize(1);
        assertThat(sendsOfType(user.getId(), "SMS_SENT", "phone_number_changed")).isEmpty();
    }

    @Test
    void emailChange_completedTwice_recordsOneNotice() {
        User user = newUser(null, false);
        UUID sessionId = verifiedEmailSession(user.getId(), user.getEmail(), randomEmail());
        var request = new com.finora.dto.EmailChangeDtos.CompleteRequest(sessionId.toString());

        emailChangeService.complete(user.getId(), request, UUID.randomUUID());
        emailChangeService.complete(user.getId(), request, UUID.randomUUID());

        assertThat(sendsOfType(user.getId(), "EMAIL_SENT", "email_address_changed")).hasSize(1);
    }

    /**
     * The change runs to its last line and then the transaction around it rolls back. This is the
     * case that separates "sent after commit" from "sent at the end of the method": a notice sent
     * from inside the method would already be out, and its audit row, written in a transaction of
     * its own, would still be here.
     */
    @Test
    void emailChange_whoseTransactionRollsBackAfterTheMethodReturns_tellsNobody() {
        User user = newUser(null, false);
        String oldEmail = user.getEmail();
        UUID sessionId = verifiedEmailSession(user.getId(), oldEmail, randomEmail());

        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            emailChangeService.complete(user.getId(),
                    new com.finora.dto.EmailChangeDtos.CompleteRequest(sessionId.toString()), UUID.randomUUID());
            status.setRollbackOnly();
        });

        assertThat(userRepository.findById(user.getId()).orElseThrow().getEmail()).isEqualTo(oldEmail);
        assertThat(sendsOfType(user.getId(), "EMAIL_SENT", "email_address_changed")).isEmpty();
    }

    @Test
    void phoneChange_whoseTransactionRollsBackAfterTheMethodReturns_tellsNobody() {
        User user = newUser(randomPhoneNumber(), true);
        UUID loginSessionId = UUID.randomUUID();
        UUID sessionId = verifiedPhoneSession(user, randomPhoneNumber(), loginSessionId);

        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            phoneChangeService.complete(user.getId(),
                    new com.finora.dto.PhoneChangeDtos.CompleteRequest(sessionId.toString()), loginSessionId);
            status.setRollbackOnly();
        });

        assertThat(userRepository.findById(user.getId()).orElseThrow().getPhoneNumber()).isEqualTo(user.getPhoneNumber());
        assertThat(sendsOfType(user.getId(), "EMAIL_SENT", "phone_number_changed")).isEmpty();
        assertThat(sendsOfType(user.getId(), "SMS_SENT", "phone_number_changed")).isEmpty();
    }

    @Test
    void adminChange_whoseTransactionRollsBackAfterTheMethodReturns_tellsNobody() {
        User customer = newUser(randomPhoneNumber(), true);
        User admin = newUser(null, false);

        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            adminUserService.updateProfile(admin.getId(), customer.getId(),
                    new AdminUpdateUserRequest(null, randomPhoneNumber(), null, null));
            status.setRollbackOnly();
        });

        assertThat(sendsOfType(customer.getId(), "EMAIL_SENT", "phone_number_changed")).isEmpty();
        assertThat(sendsOfType(customer.getId(), "SMS_SENT", "phone_number_changed")).isEmpty();
    }

    /** The address was taken by another account between start and complete, so the change fails
     *  part-way and nothing is written. The old address is not told about a change that never
     *  happened. */
    @Test
    void emailChange_thatFailsBecauseTheAddressWasTaken_tellsNobody() {
        User user = newUser(null, false);
        String oldEmail = user.getEmail();
        String requestedEmail = randomEmail();
        UUID sessionId = verifiedEmailSession(user.getId(), oldEmail, requestedEmail);
        User anotherUser = new User();
        anotherUser.setEmail(requestedEmail);
        anotherUser.setPasswordHash("irrelevant-hash");
        anotherUser.setFullName("Another User");
        userRepository.save(anotherUser);

        assertThatThrownBy(() -> emailChangeService.complete(user.getId(),
                new com.finora.dto.EmailChangeDtos.CompleteRequest(sessionId.toString()), UUID.randomUUID()))
                .isInstanceOf(DataIntegrityViolationException.class);

        assertThat(userRepository.findById(user.getId()).orElseThrow().getEmail()).isEqualTo(oldEmail);
        assertThat(sendsOfType(user.getId(), "EMAIL_SENT", "email_address_changed")).isEmpty();
    }

    @Test
    void phoneChange_replacingAConfirmedNumber_recordsTheEmailAndTheTextToTheOldNumber() {
        User user = newUser(randomPhoneNumber(), true);
        UUID loginSessionId = UUID.randomUUID();
        UUID sessionId = verifiedPhoneSession(user, randomPhoneNumber(), loginSessionId);

        phoneChangeService.complete(user.getId(),
                new com.finora.dto.PhoneChangeDtos.CompleteRequest(sessionId.toString()), loginSessionId);

        assertThat(sendsOfType(user.getId(), "EMAIL_SENT", "phone_number_changed")).hasSize(1);
        assertThat(sendsOfType(user.getId(), "SMS_SENT", "phone_number_changed")).hasSize(1);
    }

    @Test
    void phoneChange_addingAFirstNumber_recordsTheEmailAndNoText() {
        User user = newUser(null, false);
        UUID loginSessionId = UUID.randomUUID();
        UUID sessionId = verifiedPhoneSession(user, randomPhoneNumber(), loginSessionId);

        phoneChangeService.complete(user.getId(),
                new com.finora.dto.PhoneChangeDtos.CompleteRequest(sessionId.toString()), loginSessionId);

        assertThat(sendsOfType(user.getId(), "EMAIL_SENT", "phone_number_changed")).hasSize(1);
        assertThat(sendsOfType(user.getId(), "SMS_SENT", "phone_number_changed")).isEmpty();
    }

    /** Refused at complete (a different sign-in session than the one that proved who was asking):
     *  the number stays, and nothing is sent. */
    @Test
    void phoneChange_thatIsRefused_tellsNobody() {
        User user = newUser(randomPhoneNumber(), true);
        UUID sessionId = verifiedPhoneSession(user, randomPhoneNumber(), UUID.randomUUID());

        assertThatThrownBy(() -> phoneChangeService.complete(user.getId(),
                new com.finora.dto.PhoneChangeDtos.CompleteRequest(sessionId.toString()), UUID.randomUUID()))
                .isInstanceOf(com.finora.exception.ApiException.class);

        assertThat(userRepository.findById(user.getId()).orElseThrow().getPhoneNumber()).isEqualTo(user.getPhoneNumber());
        assertThat(sendsOfType(user.getId(), "EMAIL_SENT", "phone_number_changed")).isEmpty();
        assertThat(sendsOfType(user.getId(), "SMS_SENT", "phone_number_changed")).isEmpty();
    }

    @Test
    void adminChangingANumber_recordsTheEmailAndTheTextToTheOldNumber() {
        User customer = newUser(randomPhoneNumber(), true);
        User admin = newUser(null, false);

        adminUserService.updateProfile(admin.getId(), customer.getId(),
                new AdminUpdateUserRequest(null, randomPhoneNumber(), null, null));

        assertThat(sendsOfType(customer.getId(), "EMAIL_SENT", "phone_number_changed")).hasSize(1);
        assertThat(sendsOfType(customer.getId(), "SMS_SENT", "phone_number_changed")).hasSize(1);
    }

    /** An admin saving the form with the number unchanged has changed nothing to tell anyone about. */
    @Test
    void adminSavingTheSameNumber_tellsNobody() {
        String number = randomPhoneNumber();
        User customer = newUser(number, true);
        User admin = newUser(null, false);

        adminUserService.updateProfile(admin.getId(), customer.getId(),
                new AdminUpdateUserRequest("Renamed", number, null, null));

        assertThat(sendsOfType(customer.getId(), "EMAIL_SENT", "phone_number_changed")).isEmpty();
        assertThat(sendsOfType(customer.getId(), "SMS_SENT", "phone_number_changed")).isEmpty();
    }

    private List<AuditLog> sendsOfType(UUID userId, String action, String type) {
        return auditLogRepository.findByUserIdOrderByCreatedAtDesc(userId).stream()
                .filter(log -> action.equals(log.getAction()))
                .filter(log -> log.getMetadata() != null && type.equals(log.getMetadata().get("type")))
                .toList();
    }
}
