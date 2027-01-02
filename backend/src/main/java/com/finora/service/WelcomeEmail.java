package com.finora.service;

import com.finora.entity.User;
import com.finora.repository.UserRepository;
import com.finora.util.AfterCommit;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executor;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;

/**
 * Welcomes a customer once, when their phone number is first verified.
 *
 * <p>It used to go out at sign-up, before that step, when the account could not be opened yet: every
 * page sends an unverified customer back to the verification screen. So it could only ask them to
 * verify a number they were already being asked to verify. It also never reached anyone who signed up
 * with Google or Apple. Now it goes when "your account is ready" is true, however they signed up.
 *
 * <p>Both ways a number becomes verified call this: {@link AuthService#verifyPhoneWithFirebase} for the
 * number given at sign-up, and {@link PhoneChangeService#complete} for a first number added after a
 * Google or Apple sign-up, and for every later change. {@code users.welcome_email_at} (V404) is
 * what makes it once: a later change, or two requests at the same moment, finds it already set.
 *
 * <p>Claimed in the caller's transaction and sent after it commits, off the request thread: the
 * customer is waiting on the verify screen, and a slow email provider must not keep them there. A
 * send that then fails is not tried again; the audit row says so. That is how it was at sign-up too,
 * and a missed welcome costs less than a second one.
 */
@Service
public class WelcomeEmail {

    private final UserRepository userRepository;
    private final EmailProvider emailProvider;
    private final AuditService auditService;
    private final Executor authEmailExecutor;

    public WelcomeEmail(UserRepository userRepository, EmailProvider emailProvider, AuditService auditService,
                        @Qualifier("authEmailExecutor") Executor authEmailExecutor) {
        this.userRepository = userRepository;
        this.emailProvider = emailProvider;
        this.auditService = auditService;
        this.authEmailExecutor = authEmailExecutor;
    }

    /** Call inside the transaction that marks the number verified. */
    public void phoneVerified(User user) {
        // An admin-portal account is a colleague's, not a customer's: nothing here is for them.
        if (User.SCOPE_ADMIN.equalsIgnoreCase(user.getAccountScope())) return;
        if (user.getEmail() == null || user.getEmail().isBlank()) return;
        UUID userId = user.getId();
        if (userRepository.claimWelcome(userId, Instant.now()) == 0) return;
        String email = user.getEmail();
        String fullName = user.getFullName();
        AfterCommit.run("welcome email", () -> authEmailExecutor.execute(() -> {
            EmailResult result = emailProvider.sendWelcomeEmail(email, fullName);
            // recordEvenOnRollback, not record: see PasswordChangedNotice.
            auditService.recordEvenOnRollback(userId, "EMAIL_SENT", "User", userId, Map.of(
                    "type", "welcome", "provider", result.provider().name(), "success", result.success()));
        }));
    }
}
