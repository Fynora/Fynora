package com.finora.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;

/**
 * FYN-17. Requests for a customer's two-step settings under {@code /api/v1/mfa}. Each change
 * carries the first sign-in step again: the current password, or for a Google or Apple account a
 * token from signing in with it just now (see {@code GoogleReauthVerifier}). Responses reuse
 * {@link AdminMfaDtos}' enrolment and recovery-code shapes, which are the same for both portals.
 */
public final class CustomerMfaDtos {

    private CustomerMfaDtos() {
    }

    @Schema(name = "CustomerMfaEnrollRequest")
    /** {@code firebaseIdToken}: Firebase's proof that the account's phone just got a code, as in
     *  the password change's verify step. */
    public record EnrollRequest(String currentPassword, String googleIdToken, String appleIdToken,
                                String firebaseIdToken) {
        /** Credentials and the code are left out, so a stray log line cannot carry them. */
        @Override
        public String toString() {
            return "EnrollRequest[credentials=<redacted>]";
        }
    }

    @Schema(name = "CustomerMfaConfirmRequest")
    public record ConfirmRequest(@NotBlank String code) {
        /** Credentials and the code are left out, so a stray log line cannot carry them. */
        @Override
        public String toString() {
            return "ConfirmRequest[credentials=<redacted>]";
        }
    }

    /** {@code code}: a current code from the authenticator, or a recovery code. */
    @Schema(name = "CustomerMfaDisableRequest")
    public record DisableRequest(String currentPassword, String googleIdToken, String appleIdToken,
                                 @NotBlank String code) {
        /** Credentials and the code are left out, so a stray log line cannot carry them. */
        @Override
        public String toString() {
            return "DisableRequest[credentials=<redacted>]";
        }
    }

    /** {@code code}: a current code from the authenticator. A recovery code is not accepted. */
    @Schema(name = "CustomerMfaRecoveryCodesRequest")
    public record RecoveryCodesRequest(String currentPassword, String googleIdToken, String appleIdToken,
                                       @NotBlank String code) {
        /** Credentials and the code are left out, so a stray log line cannot carry them. */
        @Override
        public String toString() {
            return "RecoveryCodesRequest[credentials=<redacted>]";
        }
    }
}
