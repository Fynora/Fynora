package com.finora.support;

import com.finora.dto.ApiResponse;
import com.finora.dto.PagedResponse;
import com.finora.entity.SubscriptionExitSurvey.EndedReason;
import com.finora.entity.SubscriptionExitSurvey.Provider;
import com.finora.entity.SubscriptionExitSurvey.Reason;
import com.finora.repository.SubscriptionExitSurveyRepository.Filter;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveyAnswerRow;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveyCustomer;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveySummary;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.util.UUID;

/** The Feedback page's "Subscription exit feedback" tab. Same permission as the rest of that page. */
@RestController
@RequestMapping("/api/v1/admin/feedback/subscription-exit")
@PreAuthorize("hasAuthority('SUPPORT_MANAGE')")
public class AdminSubscriptionExitSurveyController {

    private final SubscriptionExitSurveyService service;

    public AdminSubscriptionExitSurveyController(SubscriptionExitSurveyService service) {
        this.service = service;
    }

    /** {@code from} and {@code to} are the day the paid plan ended, both included. Not filtered by the customer's
     *  reason: someone who did not answer has none, so the response rate would mean nothing. */
    @GetMapping("/summary")
    public ApiResponse<ExitSurveySummary> summary(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(required = false) String planCode,
            @RequestParam(required = false) String billingCycle,
            @RequestParam(required = false) Provider provider,
            @RequestParam(required = false) EndedReason endedReason) {
        return ApiResponse.ok(service.summary(new Filter(from, to, planCode, billingCycle, provider, endedReason)));
    }

    /** The answers themselves, without who sent them. */
    @GetMapping("/answers")
    public ApiResponse<PagedResponse<ExitSurveyAnswerRow>> answers(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(required = false) String planCode,
            @RequestParam(required = false) String billingCycle,
            @RequestParam(required = false) Provider provider,
            @RequestParam(required = false) EndedReason endedReason,
            @RequestParam(required = false) Reason reason,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "25") int size) {
        return ApiResponse.ok(service.answers(new Filter(from, to, planCode, billingCycle, provider, endedReason),
                reason, page, size));
    }

    /** Who sent one answer. Its own request so that the audit log names the customer looked up. */
    @GetMapping("/answers/{id}/customer")
    public ApiResponse<ExitSurveyCustomer> customer(@PathVariable UUID id) {
        return ApiResponse.ok(service.customer(id));
    }
}
