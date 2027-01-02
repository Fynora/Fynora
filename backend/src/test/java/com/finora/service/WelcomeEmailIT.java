package com.finora.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.AuthDtos.RegisterRequest;
import com.finora.entity.User;
import com.finora.repository.AuditLogRepository;
import com.finora.repository.UserRepository;
import com.finora.testsupport.EmailThread;
import com.finora.testsupport.FakePhoneVerificationProvider;
import com.finora.testsupport.TestPhoneVerificationConfig;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadLocalRandom;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Import;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** The welcome email against a real database: after the phone number is verified, and once. The no-op
 *  provider is in use, so what is counted is the audit row each attempt writes. */
@Import(TestPhoneVerificationConfig.class)
class WelcomeEmailIT extends AbstractIntegrationTest {

    @Autowired private AuthService authService;
    @Autowired private WelcomeEmail welcomeEmail;
    @Autowired private UserRepository userRepository;
    @Autowired private AuditLogRepository auditLogRepository;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired @Qualifier("authEmailExecutor") private Executor authEmailExecutor;

    private long welcomes(UUID userId) {
        EmailThread.waitUntilDone(authEmailExecutor);
        return auditLogRepository.findByUserIdOrderByCreatedAtDesc(userId).stream()
                .filter(a -> "EMAIL_SENT".equals(a.getAction()) && "welcome".equals(a.getMetadata().get("type"))).count();
    }

    private static String newNumber() {
        return "+919" + String.format("%09d", ThreadLocalRandom.current().nextInt(1_000_000_000));
    }

    private User savedUser(String scope) {
        User user = new User();
        user.setEmail("welcome-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Welcome Test");
        user.setAccountScope(scope);
        return userRepository.save(user);
    }

    private void phoneVerified(User user) {
        new TransactionTemplate(transactionManager).executeWithoutResult(s -> welcomeEmail.phoneVerified(user));
    }

    @Test
    void goesWhenTheSignUpNumberIsVerified_notBefore() {
        String email = "welcome-it-" + UUID.randomUUID() + "@example.com";
        String number = newNumber();
        authService.register(new RegisterRequest(email, "Tm9-vexing-Lantern", "Welcome Test", number, null));
        UUID userId = userRepository.findByEmailIgnoreCaseAndAccountScope(email, User.SCOPE_USER).orElseThrow().getId();
        assertThat(welcomes(userId)).isZero();

        authService.verifyPhoneWithFirebase(userId, FakePhoneVerificationProvider.tokenFor(number));

        assertThat(welcomes(userId)).isEqualTo(1);
    }

    /** A later change of number verifies one again. */
    @Test
    void goesOnce() {
        User user = savedUser(User.SCOPE_USER);

        phoneVerified(user);
        phoneVerified(user);

        assertThat(welcomes(user.getId())).isEqualTo(1);
    }

    @Test
    void twoRequestsAtOnce_sendOne() throws Exception {
        User user = savedUser(User.SCOPE_USER);
        Callable<Void> verify = () -> {
            phoneVerified(user);
            return null;
        };
        ExecutorService pool = Executors.newFixedThreadPool(4);
        try {
            for (var done : pool.invokeAll(List.of(verify, verify, verify, verify))) done.get();
        } finally {
            pool.shutdownNow();
        }

        assertThat(welcomes(user.getId())).isEqualTo(1);
    }

    /** A verification that rolls back welcomes nobody, and leaves the welcome for the one that works. */
    @Test
    void aRolledBackVerification_sendsNothing_andKeepsTheWelcome() {
        User user = savedUser(User.SCOPE_USER);
        new TransactionTemplate(transactionManager).executeWithoutResult(s -> {
            welcomeEmail.phoneVerified(user);
            s.setRollbackOnly();
        });
        assertThat(welcomes(user.getId())).isZero();

        phoneVerified(user);

        assertThat(welcomes(user.getId())).isEqualTo(1);
    }

    @Test
    void anAdminPortalAccount_isNotWelcomed() {
        User admin = savedUser(User.SCOPE_ADMIN);

        phoneVerified(admin);

        assertThat(welcomes(admin.getId())).isZero();
    }
}
