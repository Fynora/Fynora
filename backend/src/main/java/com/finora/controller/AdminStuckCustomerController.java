package com.finora.controller;

import com.finora.dto.ApiResponse;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.StuckCustomerService;
import com.finora.security.CurrentUser;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

/**
 * Customers stuck on an upload, on the "Needs a decision" page ({@link StuckCustomerService}): the
 * open list, and marking one handled. {@code IMPORT_TRIAGE_MANAGE}, the permission that decides
 * held imports and receives the stuck-customer email.
 */
@RestController
@RequestMapping("/api/v1/admin/stuck-customers")
@PreAuthorize("hasAuthority('IMPORT_TRIAGE_MANAGE')")
public class AdminStuckCustomerController {

    private final StuckCustomerService stuckCustomers;
    private final CurrentUser currentUser;

    public AdminStuckCustomerController(StuckCustomerService stuckCustomers, CurrentUser currentUser) {
        this.stuckCustomers = stuckCustomers;
        this.currentUser = currentUser;
    }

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
