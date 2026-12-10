package com.finora.architecture.fixtures;

import com.finora.security.JwtService;
import com.finora.service.RefreshTokenService;

import java.util.UUID;

/**
 * Deliberately wrong fixture -- NOT production code, and it lives in test sources. Not a Spring
 * stereotype and has no dependencies, so component scanning never registers it.
 *
 * <p>Reproduces the shape FYN-17 closed: a sign-in path that creates its own session instead of
 * ending in {@code AuthService.completeSignIn}, and so skips the two-step code and the
 * account-status gate. Before FYN-17 five such paths existed, and only two asked admins for the
 * code.
 *
 * <p>Its only purpose is to prove {@link com.finora.architecture.SignInBoundaryArchitectureTest}
 * detects that shape. Do not "fix" it.
 */
public class UnboundedSessionMinterFixture {

    public String signInWithoutTheBoundary(RefreshTokenService refreshTokens, JwtService jwt, UUID userId) {
        var issued = refreshTokens.issue(userId);
        return jwt.generateToken(userId, "fixture@example.invalid", issued.sessionId(), "SCOPE_USER");
    }
}
