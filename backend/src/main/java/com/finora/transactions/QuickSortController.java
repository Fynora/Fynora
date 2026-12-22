package com.finora.transactions;

import com.finora.dto.ApiResponse;
import com.finora.observability.QuickSortMetrics;
import com.finora.security.CurrentUser;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Quick sort: a few payee questions in place of every waiting row. See QuickSortService. */
@RestController
@RequestMapping("/api/v1/transactions/quick-sort")
public class QuickSortController {

    private final QuickSortService quickSortService;
    private final QuickSortMetrics metrics;
    private final CurrentUser currentUser;

    public QuickSortController(QuickSortService quickSortService, QuickSortMetrics metrics, CurrentUser currentUser) {
        this.quickSortService = quickSortService;
        this.metrics = metrics;
        this.currentUser = currentUser;
    }

    /**
     * One batch. Questions the customer skipped are left out (see {@link #skip}). {@code skip} is sent
     * only by an app build from before saved skips (always, 0 included): how many questions it skipped
     * in its open screen. Such a build gets the batch exactly as before, saved skips not left out: it
     * cannot show or clear them, so leaving them out would have it say "all sorted" while they wait.
     * A current build never sends it. {@code preview}:
     * the caller only shows how many questions there are (the import summary's button), so it is
     * not counted as a batch shown.
     */
    @GetMapping
    public ApiResponse<QuickSortDto.Batch> batch(@RequestParam(required = false) Integer skip,
                                                 @RequestParam(defaultValue = "false") boolean preview,
                                                 @RequestParam(defaultValue = "QUICK_SORT") QuickSortDto.Source source) {
        QuickSortDto.Batch batch = skip == null
                ? quickSortService.batch(currentUser.id())
                : quickSortService.batch(currentUser.id(), Math.max(skip, 0));
        if (!preview) metrics.batchShown(batch.questions().size(), source);
        return ApiResponse.ok(batch);
    }

    /**
     * "Tell us who" from the Reports card: payees nothing says who they are, for {@code month} (YYYY-MM).
     * Payees the customer skipped are left out (see {@link #whoSkip}). {@code skip} is sent only by an
     * app build from before saved skips (always, 0 included), which gets the list exactly as before,
     * saved skips not left out, as {@link #batch} does for Quick sort. A current build never sends it.
     */
    @GetMapping("/who")
    public ApiResponse<QuickSortDto.WhoBatch> who(@RequestParam String month, @RequestParam(required = false) Integer skip) {
        java.time.YearMonth ym = java.time.YearMonth.parse(month);
        return ApiResponse.ok(skip == null
                ? quickSortService.whoBatch(currentUser.id(), ym)
                : quickSortService.whoBatch(currentUser.id(), ym, Math.max(skip, 0)));
    }

    /** "Not sure" in "Tell us who": the payee is not asked about there again for a while, on any device. */
    @PostMapping("/who/skip")
    public ApiResponse<QuickSortDto.SkipResult> whoSkip(@Valid @RequestBody QuickSortDto.WhoSkipRequest request) {
        return ApiResponse.ok(quickSortService.whoSkip(currentUser.id(), request));
    }

    /** "Tell us who"'s "Ask the skipped ones again": every payee skipped there is asked about again. */
    @PostMapping("/who/ask-skipped-again")
    public ApiResponse<QuickSortDto.AskSkippedAgainResult> whoAskSkippedAgain() {
        return ApiResponse.ok(quickSortService.whoAskSkippedAgain(currentUser.id()));
    }

    @PostMapping("/answer")
    public ApiResponse<QuickSortDto.AnswerResult> answer(@Valid @RequestBody QuickSortDto.AnswerRequest request) {
        return ApiResponse.ok(quickSortService.answer(currentUser.id(), request));
    }

    /** "Who is X to you?" under a person question (people relationships spec, section 6). */
    @PostMapping("/tag")
    public ApiResponse<QuickSortDto.TagResult> tag(@Valid @RequestBody QuickSortDto.TagRequest request) {
        return ApiResponse.ok(quickSortService.tag(currentUser.id(), request));
    }

    /** "Skip": the question is not asked again for a while, on any device. Nothing is filed. */
    @PostMapping("/skip")
    public ApiResponse<QuickSortDto.SkipResult> skip(@Valid @RequestBody QuickSortDto.SkipRequest request) {
        return ApiResponse.ok(quickSortService.skip(currentUser.id(), request));
    }

    /** "Ask the skipped ones again": every skipped question is asked again. */
    @PostMapping("/ask-skipped-again")
    public ApiResponse<QuickSortDto.AskSkippedAgainResult> askSkippedAgain() {
        return ApiResponse.ok(quickSortService.askSkippedAgain(currentUser.id()));
    }

    /** "Sort 10 more": recorded so the usage counters show whether one batch is enough. */
    @PostMapping("/more")
    public ApiResponse<Void> more() {
        metrics.moreTaken();
        return ApiResponse.ok(null);
    }

    @PostMapping("/keep-rest")
    public ApiResponse<QuickSortDto.KeepRestResult> keepRest(@Valid @RequestBody QuickSortDto.KeepRestRequest request) {
        return ApiResponse.ok(quickSortService.keepRest(currentUser.id(), request));
    }
}
