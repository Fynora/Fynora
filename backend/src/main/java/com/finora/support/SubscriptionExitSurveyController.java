package com.finora.support;

import com.finora.dto.ApiResponse;
import com.finora.security.CurrentUser;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveyAnswerRequest;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveyCard;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveyShowingRequest;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/** The customer's side of "why didn't you continue your paid plan?". Separate from BillingController on purpose:
 *  nothing here can touch, slow down or block a checkout or a cancellation. */
@RestController
@RequestMapping("/api/v1/subscription-exit-survey")
public class SubscriptionExitSurveyController {

    private final SubscriptionExitSurveyService service;
    private final CurrentUser currentUser;

    public SubscriptionExitSurveyController(SubscriptionExitSurveyService service, CurrentUser currentUser) {
        this.service = service;
        this.currentUser = currentUser;
    }

    /** The card to show now; {@code data} is null when there is none. */
    @GetMapping
    public ApiResponse<ExitSurveyCard> currentExitSurvey() {
        return ApiResponse.ok(service.current(currentUser.id()).orElse(null));
    }

    @PostMapping("/{id}/shown")
    public ApiResponse<Void> exitSurveyShown(@PathVariable UUID id, @Valid @RequestBody ExitSurveyShowingRequest request) {
        service.shown(currentUser.id(), id, request.showing());
        return ApiResponse.ok(null);
    }

    @PostMapping("/{id}/dismiss")
    public ApiResponse<Void> dismissExitSurvey(@PathVariable UUID id, @Valid @RequestBody ExitSurveyShowingRequest request) {
        service.dismiss(currentUser.id(), id, request.showing());
        return ApiResponse.ok(null);
    }

    @PostMapping("/{id}/answer")
    public ApiResponse<Void> answerExitSurvey(@PathVariable UUID id, @Valid @RequestBody ExitSurveyAnswerRequest request) {
        service.answer(currentUser.id(), id, request.reason(), request.comment());
        return ApiResponse.ok(null, "Thanks for the feedback");
    }
}
