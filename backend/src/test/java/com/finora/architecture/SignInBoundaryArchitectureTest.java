package com.finora.architecture;

import com.finora.architecture.registry.GuardianRule;
import com.finora.architecture.registry.GuardianSelfTest;
import com.finora.security.JwtService;
import com.finora.service.AuthService;
import com.finora.service.RefreshTokenService;
import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.domain.JavaCodeUnit;
import com.tngtech.archunit.core.domain.JavaMethodCall;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import org.junit.jupiter.api.Test;

import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * FYN-17. Every sign-in ends in {@code AuthService.completeSignIn}, which asks for the two-step
 * code before the account-status gate and before any session. Before FYN-17 five sign-in paths
 * each created their own session, and only two of them asked admins for the code; a path added
 * later would have forgotten it the same way. This makes forgetting a build failure.
 *
 * <p>A session is a refresh token ({@link RefreshTokenService#issue}) and an access token
 * ({@link JwtService#generateToken}). Each may be created only where {@link #MAY_CREATE} says, and
 * the methods that lead to them only from where {@link #MAY_CALL} says.
 */
class SignInBoundaryArchitectureTest {

    private static final String AUTH = AuthService.class.getName();
    private static final String REFRESH_TOKENS = RefreshTokenService.class.getName();
    private static final String JWT = JwtService.class.getName();

    /** {@code Owner.method} that may call {@code issue} or {@code generateToken}, with why. */
    private static final Map<String, String> MAY_CREATE = Map.of(
            AUTH + ".startSession", "the session at the end of completeSignIn / completeMfaLogin",
            AUTH + ".refuseSuspendedSignIn", "the suspended screen's session, reached only from the status gate",
            AUTH + ".refresh", "renews an existing session's access token; never starts one",
            REFRESH_TOKENS + ".issue", "its own overloads delegating to each other",
            REFRESH_TOKENS + ".issueNewSession", "the private body both public issue overloads share",
            REFRESH_TOKENS + ".rotate", "the next refresh token of an existing session; called only by refresh");

    /** Classes whose every method may sign an access token, with why. Kept to one. */
    private static final Map<String, String> MAY_SIGN_ANYWHERE_IN = Map.of(
            "com.finora.diagnostics.RuntimeDependencyVerifier",
            "signs a throwaway token for a random user and session to prove the JWT library loads;"
                    + " no refresh token, so JwtAuthFilter refuses it as a session that does not exist");

    /** {@code Owner.method} -> the only {@code Owner.method}s that may call it. */
    private static final Map<String, Set<String>> MAY_CALL = Map.of(
            AUTH + ".startSession", Set.of(AUTH + ".completeSignIn", AUTH + ".completeMfaLogin"),
            AUTH + ".enforceAccountIsSignable", Set.of(AUTH + ".completeSignIn", AUTH + ".completeMfaLogin"),
            AUTH + ".refuseSuspendedSignIn", Set.of(AUTH + ".enforceAccountIsSignable"),
            REFRESH_TOKENS + ".rotate", Set.of(AUTH + ".refresh"));

    @GuardianRule(
            id = "FG-035",
            category = GuardianRule.Category.SECURITY,
            intent = "Sessions are created only at the end of AuthService.completeSignIn or completeMfaLogin.",
            source = "FYN-17 (2026-12-10): five sign-in paths each created their own session; only two asked admins for the two-step code",
            introduced = "2026-12-10",
            owner = "architecture",
            verification = GuardianRule.Verification.SELF_TEST,
            exceptions = "MAY_CREATE, MAY_SIGN_ANYWHERE_IN")
    @Test
    void sessionsBeginOnlyAtTheSignInBoundary() {
        JavaClasses classes = ProductionClasses.INSTANCE;

        assertThat(sessionsCreatedOutsideTheBoundary(classes))
                .as("""
                        Code that creates a session (RefreshTokenService.issue or
                        JwtService.generateToken) outside AuthService.startSession. A sign-in that
                        makes its own session skips the two-step code and the account-status gate.
                        End the sign-in in AuthService.completeSignIn instead.""")
                .isEmpty();

        for (Map.Entry<String, Set<String>> rule : MAY_CALL.entrySet()) {
            Set<String> callers = callersOf(classes, rule.getKey());
            assertThat(callers)
                    .as("only %s may call %s", rule.getValue(), rule.getKey())
                    .isSubsetOf(rule.getValue());
            // An allow-list naming a method that no longer exists passes for the wrong reason.
            assertThat(callers).as("%s must still be called (allow-list out of date?)", rule.getKey())
                    .isNotEmpty();
        }
        assertThat(callersOf(classes, AUTH + ".completeSignIn"))
                .as("every sign-in method ends in completeSignIn")
                .contains(AUTH + ".finishSignIn", AUTH + ".loginWithEmailOtp", AUTH + ".loginWithPhoneOtp",
                        AUTH + ".loginWithOAuthIdentity", AUTH + ".loginWithPasskey", AUTH + ".reactivate",
                        AUTH + ".register");
    }

    @GuardianSelfTest(rule = "FG-035")
    @Test
    void theRuleDetectsASignInThatMakesItsOwnSession() {
        JavaClasses fixtures = new ClassFileImporter().importPackages("com.finora.architecture.fixtures");

        assertThat(sessionsCreatedOutsideTheBoundary(fixtures))
                .as("both halves of the fixture's own session must be flagged")
                .containsExactlyInAnyOrder(
                        "com.finora.architecture.fixtures.UnboundedSessionMinterFixture.signInWithoutTheBoundary"
                                + " -> RefreshTokenService.issue",
                        "com.finora.architecture.fixtures.UnboundedSessionMinterFixture.signInWithoutTheBoundary"
                                + " -> JwtService.generateToken");
    }

    static Set<String> sessionsCreatedOutsideTheBoundary(JavaClasses classes) {
        Set<String> offenders = new TreeSet<>();
        for (JavaClass owner : classes) {
            for (JavaCodeUnit unit : owner.getCodeUnits()) {
                for (JavaMethodCall call : unit.getMethodCallsFromSelf()) {
                    String target = call.getTargetOwner().getName();
                    boolean createsSession = (target.equals(REFRESH_TOKENS) && call.getName().equals("issue"))
                            || (target.equals(JWT) && call.getName().equals("generateToken"));
                    if (!createsSession) continue;
                    String caller = owner.getName() + "." + unit.getName();
                    if (MAY_CREATE.containsKey(caller)) continue;
                    if (target.equals(JWT) && MAY_SIGN_ANYWHERE_IN.containsKey(outermost(owner).getName())) continue;
                    offenders.add(caller + " -> " + call.getTargetOwner().getSimpleName() + "." + call.getName());
                }
            }
        }
        return offenders;
    }

    /** {@code Owner.method} of every code unit that calls {@code ownerAndMethod}. */
    private static Set<String> callersOf(JavaClasses classes, String ownerAndMethod) {
        int dot = ownerAndMethod.lastIndexOf('.');
        String targetOwner = ownerAndMethod.substring(0, dot);
        String targetName = ownerAndMethod.substring(dot + 1);
        Set<String> callers = new TreeSet<>();
        for (JavaClass owner : classes) {
            for (JavaCodeUnit unit : owner.getCodeUnits()) {
                for (JavaMethodCall call : unit.getMethodCallsFromSelf()) {
                    if (call.getTargetOwner().getName().equals(targetOwner) && call.getName().equals(targetName)) {
                        callers.add(owner.getName() + "." + unit.getName());
                    }
                }
            }
        }
        return callers;
    }

    private static JavaClass outermost(JavaClass javaClass) {
        JavaClass current = javaClass;
        while (current.getEnclosingClass().isPresent()) {
            current = current.getEnclosingClass().get();
        }
        return current;
    }
}
