package com.finora.controller;

import com.finora.dto.ApiResponse;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.StuckCustomerResendService;
import com.finora.imports.StuckCustomerService;
import com.finora.security.CurrentUser;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

/**
 * Customers stuck on an upload, on the "Needs a decision" page ({@link StuckCustomerService}): the
 * open list, marking one handled, and asking the customer to resend ({@link StuckCustomerResendService}).
 * {@code IMPORT_TRIAGE_MANAGE}, the permission that decides held imports and receives the
 * stuck-customer email.
 */
@RestController
@RequestMapping("/api/v1/admin/stuck-customers")
@PreAuthorize("hasAuthority('IMPORT_TRIAGE_MANAGE')")
public class AdminStuckCustomerController {

    private final StuckCustomerService stuckCustomers;
    private final StuckCustomerResendService resend;
    private final CurrentUser currentUser;

    public AdminStuckCustomerController(StuckCustomerService stuckCustomers, StuckCustomerResendService resend,
                                        CurrentUser currentUser) {
        this.stuckCustomers = stuckCustomers;
        this.resend = resend;
        this.currentUser = currentUser;
    }

    /** What sending would say, greeting "[first name]", and why it cannot be sent now, if so. */
    @GetMapping("/{id}/resend-request")
    public ApiResponse<StuckCustomerResendService.ResendPreview> resendPreview(@PathVariable UUID id) {
        return ApiResponse.ok(resend.preview(id));
    }

    /**
     * Emails the customer asking them to resend the statement. 404 when the episode is not open; 409
     * when it cannot be sent now (the message says why); 400 for a reason outside 15 to 500
     * characters.
     */
    @PostMapping("/{id}/resend-request")
    public ApiResponse<StuckCustomerResendService.ResendSent> requestResend(@PathVariable UUID id,
                                                                     @RequestBody ResendRequestBody body) {
        return ApiResponse.ok(resend.request(id, currentUser.id(), body.reason(), body.markHandled()),
                "Email queued");
    }

    /** @param markHandled also mark the customer handled, as the "Handled" button does */
    public record ResendRequestBody(String reason, boolean markHandled) {}

    @GetMapping
    public ApiResponse<List<StuckCustomerService.StuckCustomer>> list() {
        return ApiResponse.ok(stuckCustomers.open());
    }

    /** 404 when the episode is not open: already handled by someone, or the customer has imported. */
    @PostMapping("/{id}/handled")
    public ApiResponse<Void> markHandled(@PathVariable UUID id) {
        if (!stuckCustomers.markHandled(id, currentUser.id())) throw new ApiException(ErrorCode.NOT_FOUND);
        return ApiResponse.ok(null, "Marked handled");
    }
}
