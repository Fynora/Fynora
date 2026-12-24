package com.finora.controller;

import com.finora.dto.ApiResponse;
import com.finora.dto.ReferralDtos.ApplyReferralCodeRequest;
import com.finora.dto.ReferralDtos.MyReferralCodeDto;
import com.finora.dto.ReferralDtos.MyReferralsDto;
import com.finora.dto.ReferralDtos.RedeemMilestoneRequest;
import com.finora.security.CurrentUser;
import com.finora.sealedpass.SealedPassCodes;
import com.finora.sealedpass.SealedPassService;
import com.finora.service.ReferralService;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** The current user's own referral code, their referrals, and their wallet balance. */
@RestController
@RequestMapping("/api/v1/referrals")
public class ReferralController {

    private final ReferralService referralService;
    private final SealedPassService sealedPassService;
    private final CurrentUser currentUser;

    public ReferralController(ReferralService referralService, SealedPassService sealedPassService,
                              CurrentUser currentUser) {
        this.referralService = referralService;
        this.sealedPassService = sealedPassService;
        this.currentUser = currentUser;
    }

    @GetMapping("/my-code")
    public ApiResponse<MyReferralCodeDto> myCode() {
        return ApiResponse.ok(new MyReferralCodeDto(referralService.myCode(currentUser.id())));
    }

    @GetMapping("/mine")
    public ApiResponse<MyReferralsDto> mine() {
        return ApiResponse.ok(referralService.myReferrals(currentUser.id()));
    }

    /** A friend's code, entered after signing up -- see ReferralService.applyCode for the rules. A
     *  sealed pass typed here is claimed instead: to the person typing it, both are a friend's code. */
    @PostMapping("/apply-code")
    public ApiResponse<Void> applyCode(@Valid @RequestBody ApplyReferralCodeRequest request) {
        if (SealedPassCodes.normalize(request.code()) != null) {
            sealedPassService.claim(currentUser.id(), request.code());
            return ApiResponse.ok(null, "Pass opened");
        }
        referralService.applyCode(currentUser.id(), request.code());
        return ApiResponse.ok(null, "Referral code added");
    }

    @PostMapping("/redeem")
    public ApiResponse<Void> redeem(@Valid @RequestBody RedeemMilestoneRequest request) {
        referralService.redeemMilestone(currentUser.id(), request.tier());
        return ApiResponse.ok(null, "Reward redeemed");
    }
}
