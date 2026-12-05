package com.finora.controller;

import com.finora.dto.ApiResponse;
import com.finora.dto.PlusGiftDtos.GrantPlusGiftRequest;
import com.finora.dto.PlusGiftDtos.PlusGiftStateDto;
import com.finora.security.CurrentUser;
import com.finora.service.PlusGiftService;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

/** Admin "Gift Plus" (PlusGiftService): a free stretch of Plus for one customer, ending on its own.
 *  Same permission split as AdminSubscriptionController -- viewing needs _VIEW, giving or emailing
 *  needs _MANAGE. */
@RestController
@RequestMapping("/api/v1/admin/users/{userId}/plus-gift")
public class AdminPlusGiftController {

    private final PlusGiftService plusGiftService;
    private final CurrentUser currentUser;

    public AdminPlusGiftController(PlusGiftService plusGiftService, CurrentUser currentUser) {
        this.plusGiftService = plusGiftService;
        this.currentUser = currentUser;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('SUBSCRIPTION_MANAGEMENT_VIEW')")
    public ApiResponse<PlusGiftStateDto> state(@PathVariable UUID userId) {
        return ApiResponse.ok(plusGiftService.state(userId));
    }

    @PostMapping
    @PreAuthorize("hasAuthority('SUBSCRIPTION_MANAGEMENT_MANAGE')")
    public ApiResponse<PlusGiftStateDto> grant(@PathVariable UUID userId, @Valid @RequestBody GrantPlusGiftRequest request) {
        return ApiResponse.ok(plusGiftService.grant(userId, request.months(), request.reason().trim(), currentUser.id()),
                "Plus gifted");
    }

    @PostMapping("/email")
    @PreAuthorize("hasAuthority('SUBSCRIPTION_MANAGEMENT_MANAGE')")
    public ApiResponse<PlusGiftStateDto> sendEmail(@PathVariable UUID userId) {
        return ApiResponse.ok(plusGiftService.sendEmail(userId, currentUser.id()), "Gift email sent");
    }
}
