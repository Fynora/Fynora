package com.finora.controller;

import com.finora.dto.ApiResponse;
import com.finora.dto.FynAskDtos.FynAgreeRequest;
import com.finora.dto.FynAskDtos.FynAskRequest;
import com.finora.dto.FynAskDtos.FynAskResponse;
import com.finora.dto.FynAskDtos.FynChat;
import com.finora.dto.FynAskDtos.FynChatList;
import com.finora.dto.FynAskDtos.FynHome;
import com.finora.entity.FeatureEntitlement;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.security.CurrentUser;
import com.finora.service.EntitlementService;
import com.finora.service.FeatureFlagService;
import com.finora.service.FynAskService;
import com.finora.service.FynChatsService;
import com.finora.service.FynHomeService;
import com.finora.service.TermsConsentService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * Ask Fyn without AI (docs/superpowers/specs/2026-12-25-ask-fyn-redesign-design.md): tapped questions, the
 * opening screen and past chats. The typed chat is {@link ChatController}. All of this is a 404 while the switch is off, which tells an app to
 * keep its current screen. It works with AI features off, and when Fyn's AI is down.
 */
@RestController
@RequestMapping("/api/v1/fyn")
public class FynController {

    static final String FLAG = "FYN_ANSWERS";

    private final FynAskService askService;
    private final FynHomeService homeService;
    private final FynChatsService chatsService;
    private final FeatureFlagService featureFlags;
    private final EntitlementService entitlements;
    private final CurrentUser currentUser;
    private final TermsConsentService consent;

    public FynController(FynAskService askService, FynHomeService homeService, FynChatsService chatsService,
                         FeatureFlagService featureFlags, EntitlementService entitlements, CurrentUser currentUser,
                         TermsConsentService consent) {
        this.askService = askService;
        this.homeService = homeService;
        this.chatsService = chatsService;
        this.featureFlags = featureFlags;
        this.entitlements = entitlements;
        this.currentUser = currentUser;
        this.consent = consent;
    }

    @PostMapping("/ask")
    public ApiResponse<FynAskResponse> ask(@Valid @RequestBody FynAskRequest request) {
        return ApiResponse.ok(askService.ask(allowedUser(), request));
    }

    @GetMapping("/home")
    public ApiResponse<FynHome> home() {
        return ApiResponse.ok(homeService.home(allowedUser()));
    }

    /** The person agreed to what a typed question sends to the AI: needed once, before the first one. */
    @PostMapping("/agree")
    public ApiResponse<Void> agree(@Valid @RequestBody FynAgreeRequest request) {
        consent.agreeToFynNotice(allowedUser(), request.version());
        return ApiResponse.ok(null, "Saved");
    }

    @GetMapping("/chats")
    public ApiResponse<FynChatList> chats(@RequestParam(defaultValue = "0") int page) {
        return ApiResponse.ok(chatsService.list(allowedUser(), page));
    }

    @GetMapping("/chats/{id}")
    public ApiResponse<FynChat> oneChat(@PathVariable UUID id) {
        return ApiResponse.ok(chatsService.one(allowedUser(), id));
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
