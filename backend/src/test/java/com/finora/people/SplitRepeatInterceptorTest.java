package com.finora.people;

import com.finora.service.AuthorizationService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.User;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

/** People Part 7c: the repeat pass runs on the owner's own request, and only theirs. */
class SplitRepeatInterceptorTest {

    private final UUID userId = UUID.randomUUID();
    private final SplitRepeatService repeats = mock(SplitRepeatService.class);
    private final SplitRepeatInterceptor interceptor = new SplitRepeatInterceptor(repeats);

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
    }

    private void signInAs(String scope) {
        var principal = User.withUsername(userId.toString()).password("x")
                .authorities(new SimpleGrantedAuthority(AuthorizationService.portalAuthority(scope))).build();
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(principal, null, principal.getAuthorities()));
    }

    private boolean request() {
        return interceptor.preHandle(new MockHttpServletRequest("GET", "/api/v1/dashboard"),
                new MockHttpServletResponse(), new Object());
    }

    @Test
    void aUserPortalRequestAppliesThatUsersRepeats() {
        signInAs(com.finora.entity.User.SCOPE_USER);
        assertThat(request()).isTrue();
        verify(repeats).apply(userId);
    }

    @Test
    void anAdminPortalRequestAppliesNothing() {
        signInAs(com.finora.entity.User.SCOPE_ADMIN);
        assertThat(request()).isTrue();
        verifyNoInteractions(repeats);
    }

    @Test
    void anAnonymousRequestAppliesNothing() {
        assertThat(request()).isTrue();
        verifyNoInteractions(repeats);
    }

    @Test
    void aFailureNeverFailsTheRequest() {
        signInAs(com.finora.entity.User.SCOPE_USER);
        doThrow(new IllegalStateException("database away")).when(repeats).apply(userId);
        assertThat(request()).isTrue();
    }
}
