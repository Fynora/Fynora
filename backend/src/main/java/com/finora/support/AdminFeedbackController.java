package com.finora.support;

import com.finora.dto.ApiResponse;
import com.finora.dto.PagedResponse;
import com.finora.entity.FeedbackEntry;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** The admin feedback list. Gated on {@code SUPPORT_MANAGE} — the same permission as ticket
 *  triage, not a separate one: feedback message text is the same class of user-submitted content
 *  as a ticket description, and V149's grant already covers "read product feedback". */
@RestController
@RequestMapping("/api/v1/admin/feedback")
@PreAuthorize("hasAuthority('SUPPORT_MANAGE')")
public class AdminFeedbackController {

    private final FeedbackService feedbackService;

    public AdminFeedbackController(FeedbackService feedbackService) {
        this.feedbackService = feedbackService;
    }

    @GetMapping
    public ApiResponse<PagedResponse<FeedbackDto.AdminRow>> list(
            @RequestParam(required = false) FeedbackEntry.Type type,
            @RequestParam(required = false) FeedbackEntry.Context context,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "25") int size) {
        return ApiResponse.ok(feedbackService.adminList(type, context, page, size));
    }

    /** Phase 9's counts panel (proposal §3.4: "Counts... by Type, Context, Source"). Never filtered
     *  by the list's type/context -- see {@code FeedbackService.breakdown}'s own doc comment for why.
     *  {@code since} (an ISO instant) keeps entries created at or after it, for the admin home's
     *  "feedback this week"; without it, every entry. */
    @GetMapping("/breakdown")
    public ApiResponse<FeedbackDto.Breakdown> breakdown(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) java.time.Instant since) {
        return ApiResponse.ok(feedbackService.breakdown(since));
    }
}
