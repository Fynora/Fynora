package com.finora.service;

import com.finora.entity.User;
import com.finora.util.AfterCommit;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executor;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;

/**
 * Tells an account's owner that its password was changed, when, and from what device. Both ways of
 * changing one call this: a reset link ({@link AuthService#resetPassword}) and Settings
 * ({@link PasswordChangeService#complete}).
 *
 * <p>Sent after the change commits, off the request thread. The provider is an HTTP call, which must
 * not hold a pooled database connection or keep the person waiting, and this is the message a victim
 * relies on to notice a compromise: it must never report a change that rolled back.
 */
@Service
public class PasswordChangedNotice {

    private final EmailProvider emailProvider;
    private final AuditService auditService;
    private final SignInLabels labels;
    private final Executor authEmailExecutor;

    public PasswordChangedNotice(EmailProvider emailProvider, AuditService auditService, SignInLabels labels,
                                 @Qualifier("authEmailExecutor") Executor authEmailExecutor) {
        this.emailProvider = emailProvider;
        this.auditService = auditService;
        this.labels = labels;
        this.authEmailExecutor = authEmailExecutor;
    }

    public void send(User user, Instant changedAt) {
        UUID userId = user.getId();
        String email = user.getEmail();
        boolean admin = User.SCOPE_ADMIN.equalsIgnoreCase(user.getAccountScope());
        String device = labels.device();
        String browser = labels.appOrBrowser();
        AfterCommit.run("password changed email", () -> authEmailExecutor.execute(() -> {
            EmailResult result = emailProvider.sendPasswordChangedEmail(email, changedAt, device, browser, admin);
            // recordEvenOnRollback, not record: inside an after-commit step a plain record() joins
            // the transaction that has just committed and the row is never stored.
            auditService.recordEvenOnRollback(userId, "EMAIL_SENT", "User", userId, Map.of(
                    "type", "password_changed", "provider", result.provider().name(), "success", result.success()));
        }));
    }
}
