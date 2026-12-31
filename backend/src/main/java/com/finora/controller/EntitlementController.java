package com.finora.controller;

import com.finora.dto.ApiResponse;
import com.finora.dto.BillingDtos.EntitlementsDto;
import com.finora.entity.FeatureEntitlement;
import com.finora.entity.QuickNote;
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

    /**
     * Besides the plan's own features, names two things that are not part of any plan, each while its own switch
     * is on. Absent means off.
     * <ul>
     *   <li>{@code FYN_ANSWERS}, for someone whose plan has the chat: tells the apps which Ask Fyn to draw.</li>
     *   <li>{@code QUICK_NOTES}, for everyone, with a plan or without: tells the phone to show Quick note.</li>
     * </ul>
     */
    @GetMapping
    public ApiResponse<EntitlementsDto> mine() {
        EntitlementsDto mine = entitlementService.entitlementsFor(currentUser.id());
        Map<String, Boolean> features = new HashMap<>(mine.features());
        if (Boolean.TRUE.equals(mine.features().get(FeatureEntitlement.FYN_CHAT))
                && featureFlags.isEnabled(FynController.FLAG)) {
            features.put(FynController.FLAG, true);
        }
        if (featureFlags.isEnabled(QuickNote.FLAG)) {
            features.put(QuickNote.FLAG, true);
        }
        return ApiResponse.ok(new EntitlementsDto(mine.planCode(), mine.planName(), features));
    }
}
