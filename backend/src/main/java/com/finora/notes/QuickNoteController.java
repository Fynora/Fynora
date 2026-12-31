package com.finora.notes;

import com.finora.dto.ApiResponse;
import com.finora.notes.QuickNoteDto.QuickNoteView;
import com.finora.notes.QuickNoteDto.QuickNotesPage;
import com.finora.notes.QuickNoteDto.QuickNoteSaveRequest;
import com.finora.security.CurrentUser;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * Quick notes, for the signed-in person only. Separate from TransactionController on purpose: nothing here can
 * make, change or count a payment.
 */
@RestController
@RequestMapping("/api/v1/notes")
public class QuickNoteController {

    private final QuickNoteService service;
    private final CurrentUser currentUser;

    public QuickNoteController(QuickNoteService service, CurrentUser currentUser) {
        this.service = service;
        this.currentUser = currentUser;
    }

    @GetMapping
    public ApiResponse<QuickNotesPage> listQuickNotes() {
        return ApiResponse.ok(service.list(currentUser.id()));
    }

    @PostMapping
    public ApiResponse<QuickNoteView> createQuickNote(@RequestBody QuickNoteSaveRequest request) {
        return ApiResponse.ok(service.create(currentUser.id(), request));
    }

    @PutMapping("/{id}")
    public ApiResponse<QuickNoteView> updateQuickNote(@PathVariable UUID id, @RequestBody QuickNoteSaveRequest request) {
        return ApiResponse.ok(service.update(currentUser.id(), id, request));
    }

    @DeleteMapping("/{id}")
    public ApiResponse<Void> removeQuickNote(@PathVariable UUID id) {
        service.remove(currentUser.id(), id);
        return ApiResponse.ok(null);
    }
}
