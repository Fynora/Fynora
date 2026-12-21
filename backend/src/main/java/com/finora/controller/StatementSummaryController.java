package com.finora.controller;

import com.finora.imports.summary.StatementSummaryPdfService;
import com.finora.security.CurrentUser;
import com.finora.util.DownloadHeaders;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * The Fynora summary PDF of one saved statement (Plus). Same route family as
 * {@link StatementImportController}'s {@code /{id}/file}, which serves the original upload.
 * Ownership, plan and size checks are all in {@link StatementSummaryPdfService#build}.
 */
@RestController
@RequestMapping("/api/v1/statement-imports")
public class StatementSummaryController {

    private final StatementSummaryPdfService summaryPdfService;
    private final CurrentUser currentUser;

    public StatementSummaryController(StatementSummaryPdfService summaryPdfService, CurrentUser currentUser) {
        this.summaryPdfService = summaryPdfService;
        this.currentUser = currentUser;
    }

    @GetMapping("/{id}/summary")
    public ResponseEntity<byte[]> downloadSummary(@PathVariable UUID id) {
        var file = summaryPdfService.build(currentUser.id(), id);
        // Same headers as the original download: never cached, type never sniffed.
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_PDF)
                .header(HttpHeaders.CONTENT_DISPOSITION, DownloadHeaders.attachment(file.fileName()))
                .cacheControl(CacheControl.noStore())
                .header("X-Content-Type-Options", "nosniff")
                .body(file.content());
    }
}
