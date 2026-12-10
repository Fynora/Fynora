package com.finora.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;

/**
 * The OTP-gated, session-based Change Phone Number flow -- see PhoneChangeService for the full
 * start -> verify-otp -> complete state machine these back. Mirrors PasswordChangeDtos' shape
 * (three separate request/response pairs, not one combined call) for the same reason: each step
 * is its own round trip so the backend can enforce that step N+1 never runs before step N actually
 * succeeded server-side.
 *
 * The OTP proves control of the NEW number. It does not show that the person asking owns the
 * account, so StartRequest also carries the same currentPassword/googleIdToken/appleIdToken triple
 * EmailChangeDtos.StartRequest does (security review FYN-19). PhoneChangeService's own doc comment
 * says when one of them is required and when a recent sign-in is accepted instead.
 */
public class PhoneChangeDtos {

    /** newPhoneNumber uses the same pattern registration validates against (RegisterRequest's own
     *  field) -- accepts either a leading "+" or a bare 10-15 digit string.
     *
     *  <p>currentPassword/googleIdToken/appleIdToken: which one applies depends on the account's own
     *  User.signInMethod, known only server-side (GoogleReauthVerifier). Required to replace a
     *  verified number. Optional for an account that has no verified number yet and signed in
     *  minutes ago, which is how an app released before these fields existed still sets a first
     *  number. None of the three is ever logged or written to the audit trail. */
    @Schema(name = "PhoneChangeStartRequest")
    public record StartRequest(
            @NotBlank @Pattern(regexp = AuthDtos.PHONE_REGEXP, message = AuthDtos.PHONE_MESSAGE)
            String newPhoneNumber,
            String currentPassword, String googleIdToken, String appleIdToken,
            /* FYN-17: needed only when two-step sign-in is on. Never logged. */
            String twoStepCode
    ) {
        /** A request with no credential: only ever enough for first-time set-up. */
        public StartRequest(String newPhoneNumber) {
            this(newPhoneNumber, null, null, null, null);
        }

        public StartRequest(String newPhoneNumber, String currentPassword, String googleIdToken, String appleIdToken) {
            this(newPhoneNumber, currentPassword, googleIdToken, appleIdToken, null);
        }

        /** The credentials are left out on purpose, so a stray log line cannot carry them. */
        @Override
        public String toString() {
            return "StartRequest[newPhoneNumber=<redacted>, credential=<redacted>]";
        }
    }

    /** sessionId is what the frontend carries forward to the next two steps. maskedPhone echoes
     *  back the new number (masked) for on-screen confirmation -- unlike PasswordChangeDtos'
     *  StartResponse there's no unmasked phoneNumber field to return: the frontend already has the
     *  unmasked value itself, since the user just typed it in. */
    @Schema(name = "PhoneChangeStartResponse")
    public record StartResponse(String sessionId, String maskedPhone) {}

    /** firebaseIdToken proves control of the number this session is trying to move to -- by the
     *  time a token exists at all, Firebase has already confirmed the code client-side against
     *  THAT number. */
    @Schema(name = "PhoneChangeVerifyOtpRequest")
    public record VerifyOtpRequest(@NotBlank String sessionId, @NotBlank String firebaseIdToken) {}

    @Schema(name = "PhoneChangeVerifyOtpResponse")
    public record VerifyOtpResponse(String message) {}

    @Schema(name = "PhoneChangeCompleteRequest")
    public record CompleteRequest(@NotBlank String sessionId) {}

    /** phoneNumber echoes back the number now on the account, so the frontend can update its own
     *  local state without a second GET /users/me round trip. */
    @Schema(name = "PhoneChangeCompleteResponse")
    public record CompleteResponse(String message, String phoneNumber) {}
}
