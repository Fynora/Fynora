package com.finora.sealedpass;

import com.finora.dto.ApiResponse;
import com.finora.sealedpass.SealedPassDto.ClaimPassRequest;
import com.finora.sealedpass.SealedPassDto.CreatePassRequest;
import com.finora.sealedpass.SealedPassDto.CreatedPassDto;
import com.finora.sealedpass.SealedPassDto.MyPassesDto;
import com.finora.sealedpass.SealedPassDto.PassAnswerDto;
import com.finora.sealedpass.SealedPassDto.PassPreviewDto;
import com.finora.sealedpass.SealedPassDto.PassSeenRequest;
import com.finora.sealedpass.SealedPassDto.ReceivedPassDto;
import com.finora.security.CurrentUser;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Sealed passes. {@link #preview} and {@link #seen} need no sign-in (SecurityConfig): the code in
 * the path is what the caller holds, and both are limited per address in RateLimitFilter. The code
 * pattern here is the one both of those name, so "mine" and "claim" can never be read as a code.
 */
@RestController
@RequestMapping("/api/v1/passes")
public class SealedPassController {

    private static final String CODE = "/{code:[A-Za-z0-9]{10}}";

    private final SealedPassService service;
    private final SealedPassAnswerService answers;
    private final CurrentUser currentUser;

    public SealedPassController(SealedPassService service, SealedPassAnswerService answers, CurrentUser currentUser) {
        this.service = service;
        this.answers = answers;
        this.currentUser = currentUser;
    }

    @PostMapping
    public ApiResponse<CreatedPassDto> create(@Valid @RequestBody CreatePassRequest request) {
        return ApiResponse.ok(service.create(currentUser.id(), request.question()));
    }

    @GetMapping("/mine")
    public ApiResponse<MyPassesDto> mine() {
        return ApiResponse.ok(service.mine(currentUser.id()));
    }

    @PostMapping("/claim")
    public ApiResponse<ReceivedPassDto> claim(@Valid @RequestBody ClaimPassRequest request) {
        return ApiResponse.ok(service.claim(currentUser.id(), request.code()));
    }

    /** What this person's first statement says about their friend's question. */
    @GetMapping("/answer")
    public ApiResponse<PassAnswerDto> answer() {
        return ApiResponse.ok(answers.answer(currentUser.id()));
    }

    @GetMapping(CODE)
    public ApiResponse<PassPreviewDto> preview(@PathVariable String code) {
        return ApiResponse.ok(service.preview(code));
    }

    @PostMapping(CODE + "/seen")
    public ApiResponse<Void> seen(@PathVariable String code, @Valid @RequestBody PassSeenRequest request) {
        service.seen(code, request.step());
        return ApiResponse.ok(null);
    }
}
