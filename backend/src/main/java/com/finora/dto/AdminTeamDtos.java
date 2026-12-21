package com.finora.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * The admin portal's Admins page (Sid, 2026-12-21): admin-portal accounts listed apart from
 * customer accounts, plus adding an admin and retiring one. See AdminTeamService.
 */
public final class AdminTeamDtos {

    private AdminTeamDtos() {}

    /**
     * One admin-portal account.
     *
     * @param status          ACTIVE, SUSPENDED or RETIRED (a retired account is stored as DELETED)
     * @param hasSignedIn     the account has completed a sign-in at least once
     * @param emailVerified   the account's owner opened a verification link sent to the address;
     *                        security emails go only to a verified address
     * @param twoStepEnabled  the account has a finished authenticator-app enrolment
     * @param you             this row is the signed-in admin's own account
     */
    public record AdminMemberDto(
            UUID id,
            String fullName,
            String email,
            List<String> roleNames,
            String status,
            boolean phoneVerified,
            boolean hasPhone,
            boolean emailVerified,
            boolean twoStepEnabled,
            boolean hasSignedIn,
            Instant createdAt,
            Instant retiredAt,
            boolean you) {}

    /**
     * Adds an admin-portal account. The adding admin sets a starting password: an email reset
     * link cannot be used instead, because a password reset also needs a code sent to the
     * account's phone and a new admin has no phone yet (they add one at their first sign-in).
     */
    public record AddAdminRequest(
            @Email @NotBlank @Size(max = 255) String email,
            @NotBlank @Pattern(regexp = AuthDtos.FULL_NAME_REGEXP, message = AuthDtos.FULL_NAME_MESSAGE)
            String fullName,
            @NotBlank String roleName,
            @NotBlank @Size(min = 8, max = 72, message = AuthDtos.PASSWORD_SIZE_MESSAGE)
            @com.finora.validation.PasswordFitsHash String password) {

        /** The password is left out, so a stray log line cannot carry it. */
        @Override
        public String toString() {
            return "AddAdminRequest[email=" + email + ", fullName=" + fullName + ", roleName=" + roleName + "]";
        }
    }
}
