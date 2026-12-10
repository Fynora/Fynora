package com.finora.controller;

import com.finora.dto.AdminMfaDtos.ConfirmResponse;
import com.finora.dto.AdminMfaDtos.EnrollResponse;
import com.finora.dto.ApiResponse;
import com.finora.dto.CustomerMfaDtos.ConfirmRequest;
import com.finora.dto.CustomerMfaDtos.DisableRequest;
import com.finora.dto.CustomerMfaDtos.EnrollRequest;
import com.finora.dto.CustomerMfaDtos.RecoveryCodesRequest;
import com.finora.security.CurrentUser;
import com.finora.security.JwtAuthFilter;
import com.finora.service.AdminMfaService;
import com.finora.service.AdminMfaService.CustomerStatus;
import com.finora.service.AdminMfaService.StepUp;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * FYN-17. A customer's own two-step sign-in settings. Self-service only: every call acts on the
 * signed-in account, and admin accounts are refused in {@link AdminMfaService} (they use
 * {@code /api/v1/admin-mfa}). Starting and confirming enrolment answer {@code AUTH_MFA_NOT_AVAILABLE}
 * until {@code app.customer-mfa.enrollment-enabled} is on; turning two-step off always works.
 *
 * <p>Signing in with the code is not here: it is the existing {@code POST /api/v1/auth/mfa/verify}.
 */
@RestController
@RequestMapping("/api/v1/mfa")
public class CustomerMfaController {

    private final AdminMfaService mfaService;
    private final CurrentUser currentUser;

    public CustomerMfaController(AdminMfaService mfaService, CurrentUser currentUser) {
        this.mfaService = mfaService;
        this.currentUser = currentUser;
    }

    @GetMapping("/status")
    public ApiResponse<CustomerStatus> status() {
        return ApiResponse.ok(mfaService.customerStatus(currentUser.id()));
    }

    @PostMapping("/enroll")
    public ApiResponse<EnrollResponse> enroll(@RequestBody EnrollRequest request) {
        return ApiResponse.ok(mfaService.beginCustomerEnrollment(currentUser.id(),
                new StepUp(request.currentPassword(), request.googleIdToken(), request.appleIdToken()),
                request.firebaseIdToken()));
    }

    @PostMapping("/confirm")
    public ApiResponse<ConfirmResponse> confirm(@Valid @RequestBody ConfirmRequest request,
                                                HttpServletRequest httpRequest) {
        return ApiResponse.ok(mfaService.confirmCustomerEnrollment(currentUser.id(), request.code(),
                sessionOf(httpRequest)));
    }

    @PostMapping("/disable")
    public ApiResponse<Void> disable(@Valid @RequestBody DisableRequest request, HttpServletRequest httpRequest) {
        mfaService.disableForCustomer(currentUser.id(),
                new StepUp(request.currentPassword(), request.googleIdToken(), request.appleIdToken()),
                request.code(), sessionOf(httpRequest));
        return ApiResponse.ok(null);
    }

    @PostMapping("/recovery-codes")
    public ApiResponse<ConfirmResponse> recoveryCodes(@Valid @RequestBody RecoveryCodesRequest request) {
        return ApiResponse.ok(mfaService.replaceCustomerRecoveryCodes(currentUser.id(),
                new StepUp(request.currentPassword(), request.googleIdToken(), request.appleIdToken()),
                request.code()));
    }

    /** The session making the change, from its access token's sid claim (see
     *  {@code UserController.completePasswordChange}): it stays signed in when the others end. */
    private static UUID sessionOf(HttpServletRequest httpRequest) {
        return (UUID) httpRequest.getAttribute(JwtAuthFilter.SESSION_ID_ATTRIBUTE);
    }
}
