package com.finora.controller;

import com.finora.dto.AdminPasskeyDtos.CeremonyResponse;
import com.finora.dto.AdminPasskeyDtos.FinishRegistrationRequest;
import com.finora.dto.AdminPasskeyDtos.PasskeyDto;
import com.finora.dto.AdminPasskeyDtos.StartRegistrationRequest;
import com.finora.dto.ApiResponse;
import com.finora.security.CurrentUser;
import com.finora.service.AdminPasskeyService;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

/**
 * Admin passkeys (V383). The signed-in admin's own passkeys: list, add, remove. Self-service only:
 * every method acts on {@code currentUser.id()}, never an id from the path or body, and is gated
 * on {@code PORTAL_ADMIN} rather than a fine-grained permission, for the reason
 * {@link AdminMfaController} gives.
 *
 * <p>Signing in with a passkey is not here: it is {@code POST /api/v1/auth/passkey/start} and
 * {@code /finish}, which need no session.
 */
@RestController
@RequestMapping("/api/v1/admin-passkeys")
@PreAuthorize("hasAuthority('PORTAL_ADMIN')")
public class AdminPasskeyController {

    private final AdminPasskeyService passkeyService;
    private final CurrentUser currentUser;

    public AdminPasskeyController(AdminPasskeyService passkeyService, CurrentUser currentUser) {
        this.passkeyService = passkeyService;
        this.currentUser = currentUser;
    }

    @GetMapping
    public ApiResponse<List<PasskeyDto>> list() {
        return ApiResponse.ok(passkeyService.list(currentUser.id()));
    }

    @PostMapping("/register/start")
    public ApiResponse<CeremonyResponse> startRegistration(@RequestBody StartRegistrationRequest request) {
        return ApiResponse.ok(passkeyService.startRegistration(currentUser.id(), request.currentPassword(), request.code(),
                currentUser.id()));
    }

    @PostMapping("/register/finish")
    public ApiResponse<PasskeyDto> finishRegistration(@Valid @RequestBody FinishRegistrationRequest request) {
        return ApiResponse.ok(passkeyService.finishRegistration(currentUser.id(), request.ceremonyId(),
                request.credential(), request.name(), currentUser.id()), "Passkey added.");
    }

    @DeleteMapping("/{id}")
    public ApiResponse<Void> remove(@PathVariable UUID id) {
        passkeyService.remove(currentUser.id(), id, currentUser.id());
        return ApiResponse.ok(null, "Passkey removed.");
    }
}
