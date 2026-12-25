package com.finora.controller;

import com.finora.dto.ApiResponse;
import com.finora.dto.BillingDtos.EntitlementsDto;
import com.finora.entity.FeatureEntitlement;
import com.finora.security.CurrentUser;
import com.finora.service.EntitlementService;
import com.finora.service.FeatureFlagService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.HashMap;
import java.util.Map;

/** D-28 PR4-A. What {@code PremiumFeatureGate} (frontend) reads to decide whether to show or gate
 *  a feature -- the current user's own plan and entitlement map. */
@RestController
@RequestMapping("/api/v1/entitlements")
public class EntitlementController {

    private final EntitlementService entitlementService;
    private final FeatureFlagService featureFlags;
    private final CurrentUser currentUser;

    public EntitlementController(EntitlementService entitlementService, FeatureFlagService featureFlags,
                                 CurrentUser currentUser) {
        this.entitlementService = entitlementService;
        this.featureFlags = featureFlags;
        this.currentUser = currentUser;
    }

    /** Also names {@code FYN_ANSWERS} while its switch is on, for someone whose plan has the chat. It is not
     *  part of a plan: it tells the apps which Ask Fyn to draw. Absent means today's. */
    @GetMapping
    public ApiResponse<EntitlementsDto> mine() {
        EntitlementsDto mine = entitlementService.entitlementsFor(currentUser.id());
        if (!Boolean.TRUE.equals(mine.features().get(FeatureEntitlement.FYN_CHAT))
                || !featureFlags.isEnabled(FynController.FLAG)) {
            return ApiResponse.ok(mine);
        }
        Map<String, Boolean> features = new HashMap<>(mine.features());
        features.put(FynController.FLAG, true);
        return ApiResponse.ok(new EntitlementsDto(mine.planCode(), mine.planName(), features));
    }
}
