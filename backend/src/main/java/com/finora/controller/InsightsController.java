package com.finora.controller;

import com.finora.dto.ApiResponse;
import com.finora.dto.FynInsightsNarrationDto;
import com.finora.dto.InsightAcknowledgementDto;
import com.finora.dto.InsightSavedRowDto;
import com.finora.dto.InsightsDto;
import com.finora.dto.InsightsPageDto;
import com.finora.exception.ApiException;
import com.finora.security.CurrentUser;
import com.finora.service.AiInsightService;
import com.finora.service.InsightAcknowledgementService;
import com.finora.service.InsightsPageService;
import com.finora.service.InsightsService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/v1/insights")
public class InsightsController {

    private final InsightsService insightsService;
    private final InsightsPageService insightsPageService;
    private final AiInsightService aiInsightService;
    private final InsightAcknowledgementService insightAcknowledgementService;
    private final CurrentUser currentUser;

    public InsightsController(InsightsService insightsService, InsightsPageService insightsPageService, AiInsightService aiInsightService,
                               InsightAcknowledgementService insightAcknowledgementService, CurrentUser currentUser) {
        this.insightsService = insightsService;
        this.insightsPageService = insightsPageService;
        this.insightAcknowledgementService = insightAcknowledgementService;
        this.aiInsightService = aiInsightService;
        this.currentUser = currentUser;
    }

    @GetMapping
    public ApiResponse<InsightsDto> insights(@RequestParam(required = false) String month) {
        // Parsed here so a month that cannot exist is a 400 (see MonthParam), and passed on in the
        // canonical form the service compares months in.
        String requested = month == null || month.isBlank() ? null : com.finora.util.MonthParam.parse(month).toString();
        return ApiResponse.ok(insightsService.build(currentUser.id(), requested));
    }

    /** The new page, whole: every figure and sentence but "Worth a look", which is /look-at. */
    @GetMapping("/page")
    public ApiResponse<InsightsPageDto> insightsPage(@RequestParam(required = false) String month) {
        String requested = month == null || month.isBlank() ? null : com.finora.util.MonthParam.parse(month).toString();
        InsightsPageDto page = insightsPageService.page(currentUser.id(), requested);
        return ApiResponse.ok(page.questions().isEmpty() ? page
                : page.withAiAnswers(aiInsightService.offersAnswers(currentUser.id())));
    }

    /** The rows this user marked "Got it" (V277); the app hides them. */
    @GetMapping("/acknowledgements")
    public ApiResponse<List<InsightAcknowledgementDto>> acknowledgements() {
        return ApiResponse.ok(insightAcknowledgementService.list(currentUser.id()));
    }

    /** "Got it" on one row. Idempotent: the same kind and key again changes nothing. */
    @PostMapping("/acknowledgements")
    public ApiResponse<Void> acknowledge(@Valid @RequestBody InsightAcknowledgementDto request) {
        insightAcknowledgementService.acknowledge(currentUser.id(), request);
        return ApiResponse.ok(null, "Saved");
    }

    /** Undo of "Got it". The key names a payee, so it travels in the body, never in the address. */
    @DeleteMapping("/acknowledgements")
    public ApiResponse<Void> undoAcknowledgement(@Valid @RequestBody InsightAcknowledgementDto request) {
        insightAcknowledgementService.undo(currentUser.id(), request);
        return ApiResponse.ok(null, "Undone");
    }

    /** "Check later" on one row (V388). Repeating it changes nothing, as does removing a row not kept. */
    @PutMapping("/saved")
    public ApiResponse<Void> save(@Valid @RequestBody InsightSavedRowDto request) {
        insightAcknowledgementService.save(currentUser.id(), request);
        return ApiResponse.ok(null, "Saved");
    }

    @DeleteMapping("/saved")
    public ApiResponse<Void> unsave(@Valid @RequestBody InsightSavedRowDto request) {
        insightAcknowledgementService.unsave(currentUser.id(), request);
        return ApiResponse.ok(null, "Removed");
    }

    /** The website's narration slot, served from the AI month story (AI insights foundation,
     *  docs/superpowers/specs/2026-10-22-ai-insights-foundation-design.md §8.4): the stored story, or
     *  one written now when it may be. Anything other than an AI story -- not allowed, unavailable,
     *  nothing to describe, a failed check -- is 404, which the page shows as no narration. Its own
     *  endpoint, deliberately: nothing here can affect {@link #insights}. The website moves to
     *  GET/POST /story (with its label and feedback) in its own PR; this stays for the version live now. */
    @GetMapping("/narration")
    public ApiResponse<FynInsightsNarrationDto> narration(@RequestParam(required = false) String month) {
        // A month that can exist, not only one shaped like it.
        month = com.finora.util.MonthParam.requestMonth(month);
        AiInsightService.TextView story = aiInsightService.getStory(currentUser.id(), month);
        if (!"ready".equals(story.status()) && story.canGenerate()) {
            story = aiInsightService.generateStory(currentUser.id(), month);
        }
        if (!"ready".equals(story.status()) || !story.writtenByAi() || story.text() == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Nothing to narrate for this month yet.");
        }
        return ApiResponse.ok(new FynInsightsNarrationDto(story.text()));
    }
}
