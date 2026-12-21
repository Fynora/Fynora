package com.finora.dto;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.UUID;

/** Admin passkeys (V383): adding, listing and removing them, and signing in with one. */
public final class AdminPasskeyDtos {

    private AdminPasskeyDtos() {}

    /** One passkey, as Settings lists it. {@code synced}: the passkey is copied to the person's
     *  other devices by their password manager (iCloud Keychain, Google Password Manager). */
    public record PasskeyDto(UUID id, String name, Instant createdAt, Instant lastUsedAt, boolean synced) {}

    /** Both sign-in steps again: the password, and the authenticator code once two-step is on. */
    public record StartRegistrationRequest(String currentPassword, String code) {
        @Override
        public String toString() {
            return "StartRegistrationRequest[currentPassword=<hidden>, code=<hidden>]";
        }
    }

    /**
     * A ceremony begun: its id, to send back with the browser's answer, and the options to hand
     * to {@code navigator.credentials.create()} or {@code .get()}, in the WebAuthn JSON form
     * (binary values as base64url).
     */
    public record CeremonyResponse(UUID ceremonyId, JsonNode options) {}

    public record FinishRegistrationRequest(
            @NotNull UUID ceremonyId,
            @NotNull JsonNode credential,
            @NotBlank @Size(max = 60) String name) {}

    public record PasskeySignInRequest(@NotNull UUID ceremonyId, @NotNull JsonNode credential) {}
}
