package com.finora.payee;

import com.finora.dto.ApiResponse;
import com.finora.security.CurrentUser;
import jakarta.validation.Valid;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

/** "Same person as…" / "Same payee as…" (payee joins design, 2026-12-01). */
@RestController
@RequestMapping("/api/v1/payees/joins")
@Validated
public class PayeeJoinController {

    private final PayeeJoinService joins;
    private final CurrentUser currentUser;

    public PayeeJoinController(PayeeJoinService joins, CurrentUser currentUser) {
        this.joins = joins;
        this.currentUser = currentUser;
    }

    /** For one payment: whether joining is offered, and the spellings already joined to its payee. */
    @GetMapping
    public ApiResponse<PayeeJoinDtos.JoinsView> payeeJoins(@RequestParam UUID txnId) {
        return ApiResponse.ok(joins.view(currentUser.id(), txnId));
    }

    @GetMapping("/candidates")
    public ApiResponse<List<PayeeJoinDtos.JoinCandidate>> payeeJoinCandidates(@RequestParam UUID txnId,
                                                                          @RequestParam(required = false) String q) {
        return ApiResponse.ok(joins.candidates(currentUser.id(), txnId, q));
    }

    @PostMapping("/preview")
    public ApiResponse<PayeeJoinDtos.JoinPreview> payeeJoinPreview(@Valid @RequestBody PayeeJoinDtos.JoinPreviewRequest request) {
        return ApiResponse.ok(joins.preview(currentUser.id(), request.txnId(), request.mainTxnId(), request.mainKey()));
    }

    @PostMapping
    public ApiResponse<PayeeJoinDtos.JoinDto> payeeJoin(@Valid @RequestBody PayeeJoinDtos.JoinRequest request) {
        return ApiResponse.ok(joins.join(currentUser.id(), request.txnId(), request.mainTxnId(), request.mainKey(),
                request.whoType()), "Joined");
    }

    @PostMapping("/{id}/undo-preview")
    public ApiResponse<PayeeJoinDtos.JoinUndoPreview> payeeJoinUndoPreview(@PathVariable UUID id) {
        return ApiResponse.ok(joins.undoPreview(currentUser.id(), id));
    }

    @DeleteMapping("/{id}")
    public ApiResponse<Void> payeeJoinUndo(@PathVariable UUID id) {
        joins.undo(currentUser.id(), id);
        return ApiResponse.ok(null, "Not the same any more");
    }
}
