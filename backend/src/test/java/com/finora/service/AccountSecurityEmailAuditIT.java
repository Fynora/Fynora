package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.AuditLog;
import com.finora.entity.PasswordChangeSession;
import com.finora.entity.User;
import com.finora.repository.AuditLogRepository;
import com.finora.repository.PasswordChangeSessionRepository;
import com.finora.repository.UserRepository;
import com.finora.testsupport.EmailThread;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executor;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The record that a security email was attempted has to survive being written after the commit.
 *
 * <p>Three account-security emails (the link for a new email address, "your password was
 * changed", "your account was deactivated") are sent from an after-commit step, and each writes an
 * {@code EMAIL_SENT} audit row saying whether the send worked. Written with a plain
 * {@code AuditService.record}, that row joins the transaction that has just committed and is never
 * stored (see {@code AuditService.recordEvenOnRollback}, and {@code AuthServiceEmailAuditIT} for
 * the same fault found earlier in {@code AuthService}). Nothing failed and nothing was logged; the
 * row was simply absent, so nobody could later tell from the audit trail whether a customer had
 * been sent the message.
 *
 * <p>Only a real transaction manager shows this, which is why each case reads the row back from
 * Postgres. No email provider is configured in this suite, so each row says {@code success=false};
 * what is checked is that the row exists.
 */
class AccountSecurityEmailAuditIT extends AbstractIntegrationTest {

    private static final String PASSWORD = "correct horse battery staple";

    @Autowired private UserRepository userRepository;
    @Autowired private PasswordChangeSessionRepository passwordSessionRepository;
    @Autowired private AuditLogRepository auditLogRepository;
    @Autowired private PasswordEncoder passwordEncoder;
    @Autowired private EmailChangeService emailChangeService;
    @Autowired private PasswordChangeService passwordChangeService;
    @Autowired private UserAccountLifecycleService lifecycleService;
    @Autowired @Qualifier("authEmailExecutor") private Executor authEmailExecutor;

    private UUID userId;

    @BeforeEach
    void setUp() {
        User user = new User();
        user.setEmail("email-audit-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash(passwordEncoder.encode(PASSWORD));
        user.setFullName("Email Audit Test User");
        userId = userRepository.save(user).getId();
    }

    @Test
    void startingAnEmailChange_recordsThatTheConfirmationLinkWasSent() {
        emailChangeService.start(userId, new com.finora.dto.EmailChangeDtos.StartRequest(
                PASSWORD, null, null, "target-" + UUID.randomUUID() + "@example.com"));

        assertThat(emailsRecorded("email_change_verification")).hasSize(1);
    }

    @Test
    void completingAPasswordChange_recordsThatThePasswordChangedEmailWasSent() {
        PasswordChangeSession session = new PasswordChangeSession();
        session.setUserId(userId);
        session.setStatus(PasswordChangeSession.Status.OTP_VERIFIED);
        session.setCurrentPasswordVerifiedAt(Instant.now());
        session.setOtpVerifiedAt(Instant.now());
        session.setExpiresAt(Instant.now().plusSeconds(600));
        UUID sessionId = passwordSessionRepository.save(session).getId();

        passwordChangeService.complete(userId, new com.finora.dto.PasswordChangeDtos.CompleteRequest(
                sessionId.toString(), "Quartz-Lantern-Harbour-48", true, null), UUID.randomUUID());

        assertThat(emailsRecorded("password_changed")).hasSize(1);
    }

    @Test
    void deactivatingAnAccount_recordsThatTheDeactivatedEmailWasSent() {
        lifecycleService.deactivate(userId, PASSWORD, null, null, "TAKING_A_BREAK", null);

        assertThat(emailsRecorded("account_deactivated")).hasSize(1);
    }

    /** This one is sent outside any transaction (see {@code requestDeletion}'s own doc comment),
     *  where a plain record() is stored. Pinned here so a change to that arrangement shows up. */
    @Test
    void deletingAnAccount_recordsThatTheAccountDeletedEmailWasSent() {
        PasswordChangeSession session = new PasswordChangeSession();
        session.setUserId(userId);
        session.setStatus(PasswordChangeSession.Status.OTP_VERIFIED);
        session.setCurrentPasswordVerifiedAt(Instant.now());
        session.setOtpVerifiedAt(Instant.now());
        session.setExpiresAt(Instant.now().plusSeconds(600));
        UUID sessionId = passwordSessionRepository.save(session).getId();

        lifecycleService.requestDeletion(userId, sessionId.toString());

        assertThat(emailsRecorded("account_deleted")).hasSize(1);
    }

    private List<AuditLog> emailsRecorded(String type) {
        EmailThread.waitUntilDone(authEmailExecutor);
        return auditLogRepository.findByUserIdOrderByCreatedAtDesc(userId).stream()
                .filter(log -> "EMAIL_SENT".equals(log.getAction()))
                .filter(log -> log.getMetadata() != null && type.equals(log.getMetadata().get("type")))
                .toList();
    }
}
