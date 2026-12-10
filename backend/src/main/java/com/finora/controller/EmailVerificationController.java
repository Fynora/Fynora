package com.finora.controller;

import com.finora.dto.ApiResponse;
import com.finora.dto.AuthDtos.ResendEmailVerificationResponse;
import com.finora.security.CurrentUser;
import com.finora.service.AuthService;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * FYN-17. The signed-in side of email verification: send the verification email again. Opening
 * the link stays on {@code POST /api/v1/auth/verify-email}. See
 * {@link AuthService#resendEmailVerification} for why the new link only works while signed in.
 */
@RestController
@RequestMapping("/api/v1/users/me/email-verification")
public class EmailVerificationController {

    private final AuthService authService;
    private final CurrentUser currentUser;

    public EmailVerificationController(AuthService authService, CurrentUser currentUser) {
        this.authService = authService;
        this.currentUser = currentUser;
    }

    @PostMapping("/resend")
    public ApiResponse<ResendEmailVerificationResponse> resend() {
        return ApiResponse.ok(authService.resendEmailVerification(currentUser.id()));
    }
}
