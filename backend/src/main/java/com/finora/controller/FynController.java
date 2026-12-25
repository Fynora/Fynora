package com.finora.controller;

import com.finora.dto.ApiResponse;
import com.finora.dto.FynAskDtos.FynAskRequest;
import com.finora.dto.FynAskDtos.FynAskResponse;
import com.finora.entity.FeatureEntitlement;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.security.CurrentUser;
import com.finora.service.EntitlementService;
import com.finora.service.FeatureFlagService;
import com.finora.service.FynAskService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * Ask Fyn without AI (docs/superpowers/specs/2026-12-25-ask-fyn-redesign-design.md): tapped questions. The
 * typed chat is {@link ChatController}. All of this is a 404 while the switch is off, which tells an app to
 * keep its current screen. It works with AI features off, and when Fyn's AI is down.
 */
@RestController
@RequestMapping("/api/v1/fyn")
public class FynController {

    static final String FLAG = "FYN_ANSWERS";

    private final FynAskService askService;
    private final FeatureFlagService featureFlags;
    private final EntitlementService entitlements;
    private final CurrentUser currentUser;

    public FynController(FynAskService askService, FeatureFlagService featureFlags, EntitlementService entitlements,
                         CurrentUser currentUser) {
        this.askService = askService;
        this.featureFlags = featureFlags;
        this.entitlements = entitlements;
        this.currentUser = currentUser;
    }

    @PostMapping("/ask")
    public ApiResponse<FynAskResponse> ask(@Valid @RequestBody FynAskRequest request) {
        return ApiResponse.ok(askService.ask(allowedUser(), request));
    }

    private UUID allowedUser() {
        if (!featureFlags.isEnabled(FLAG)) throw new ApiException(HttpStatus.NOT_FOUND, "Not found.");
        UUID userId = currentUser.id();
        if (!entitlements.hasEntitlement(userId, FeatureEntitlement.FYN_CHAT)) {
            throw new ApiException(ErrorCode.ENTITLEMENT_REQUIRED);
        }
        return userId;
    }
}
