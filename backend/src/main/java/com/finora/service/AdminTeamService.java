package com.finora.service;

import com.finora.dto.AdminTeamDtos.AddAdminRequest;
import com.finora.dto.AdminTeamDtos.AdminMemberDto;
import com.finora.entity.Role;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.repository.AuditLogRepository;
import com.finora.repository.PasswordResetTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.UserAuthorityCache;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.UUID;

/**
 * The admin portal's Admins page (Sid, 2026-12-21): admin-portal (ADMIN-scope) accounts, listed
 * apart from customer accounts, plus adding an admin and retiring one.
 *
 * <p><b>Retire, not delete.</b> An admin account is never erased: audit entries, held-statement
 * reviews and many other rows name the admin who acted, and they must keep doing so. Retiring
 * takes every role away, ends every session, makes the password unknowable, and frees the email
 * address and phone number so a new admin account may use them. The name stays, so the history
 * still reads "done by" the right person. A retired account cannot be brought back.
 *
 * <p><b>Never leave the platform without an administrator.</b> Retiring an account that holds
 * SUPER_ADMIN is refused unless another active admin-portal account holds SUPER_ADMIN and has
 * already signed in at least once -- so its password is known to work. That is what makes it
 * safe for an admin to retire their own account once the account taking over has signed in.
 */
@Service
public class AdminTeamService {

    /** Shown for a retired account. Stored as {@link User#STATUS_DELETED}, the state the login
     *  and refresh paths already refuse. */
    public static final String STATUS_RETIRED = "RETIRED";

    private static final String RETIRED_EMAIL_DOMAIN = "@retired-admin.finora.invalid";
    private static final String SIGN_IN_ACTION = "USER_LOGIN";

    private final UserRepository userRepository;
    private final AuthService authService;
    private final RoleService roleService;
    private final AdminMfaService adminMfaService;
    private final RefreshTokenService refreshTokenService;
    private final PasswordResetTokenRepository resetTokenRepository;
    private final AuditLogRepository auditLogRepository;
    private final AuditService auditService;
    private final UserAuthorityCache userAuthorityCache;
    private final PasswordEncoder passwordEncoder;
    private final AdminPasskeyService adminPasskeyService;

    public AdminTeamService(UserRepository userRepository, AuthService authService, RoleService roleService,
                               AdminMfaService adminMfaService, RefreshTokenService refreshTokenService,
                               PasswordResetTokenRepository resetTokenRepository,
                               AuditLogRepository auditLogRepository, AuditService auditService,
                               UserAuthorityCache userAuthorityCache, PasswordEncoder passwordEncoder,
                               AdminPasskeyService adminPasskeyService) {
        this.userRepository = userRepository;
        this.authService = authService;
        this.roleService = roleService;
        this.adminMfaService = adminMfaService;
        this.refreshTokenService = refreshTokenService;
        this.resetTokenRepository = resetTokenRepository;
        this.auditLogRepository = auditLogRepository;
        this.auditService = auditService;
        this.userAuthorityCache = userAuthorityCache;
        this.passwordEncoder = passwordEncoder;
        this.adminPasskeyService = adminPasskeyService;
    }

    /** Every admin-portal account except first-run setup's system identity, active ones first. */
    @Transactional(readOnly = true)
    public List<AdminMemberDto> list(UUID actingAdminId) {
        List<AdminMemberDto> active = new ArrayList<>();
        List<AdminMemberDto> retired = new ArrayList<>();
        for (User user : userRepository.findByAccountScopeOrderByCreatedAtAsc(User.SCOPE_ADMIN)) {
            if (BootstrapService.BOOTSTRAP_IDENTIFIER.equalsIgnoreCase(user.getEmail())) continue;
            AdminMemberDto dto = toDto(user, actingAdminId);
            (user.isDeleted() ? retired : active).add(dto);
        }
        active.addAll(retired);
        return active;
    }

    /**
     * Adds an admin-portal account holding {@code roleName}. The role is granted through
     * RoleService.assignRole, so its rules hold here too: you cannot grant a role carrying
     * permissions you do not have.
     */
    @Transactional
    public AdminMemberDto add(UUID actingAdminId, AddAdminRequest request) {
        // First-run setup's own role: it exists only to hand SUPER_ADMIN to the first real
        // administrator, and SetupService takes it away again. No account added here needs it.
        if (BootstrapService.BOOTSTRAP_IDENTIFIER.equalsIgnoreCase(request.roleName().trim())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "That role is for first-run setup only. Choose another role.");
        }
        User created = authService.adminCreateAdminAccount(
                request.email(), request.fullName(), request.password(), actingAdminId);
        roleService.assignRole(actingAdminId, created.getId(), request.roleName().trim());
        return toDto(userRepository.findById(created.getId()).orElse(created), actingAdminId);
    }

    /** Retires an admin-portal account; see this class's own doc comment. Your own included. */
    @Transactional
    public AdminMemberDto retire(UUID actingAdminId, UUID targetId) {
        userRepository.lockSuperAdminChanges();
        User target = userRepository.findById(targetId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Admin account not found."));
        if (!User.SCOPE_ADMIN.equals(target.getAccountScope())) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                    "This is a customer account. Customer accounts are managed on the Users page.");
        }
        if (BootstrapService.BOOTSTRAP_IDENTIFIER.equalsIgnoreCase(target.getEmail())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "The setup account cannot be retired here.");
        }
        if (target.isDeleted()) {
            throw new ApiException(HttpStatus.CONFLICT, "This admin account is already retired.");
        }
        if (holdsSuperAdmin(target) && !anotherWorkingSuperAdminExists(targetId)) {
            throw new ApiException(HttpStatus.CONFLICT,
                    "Another Super Admin must sign in at least once before this account can be retired, "
                            + "so the portal is never left without one.");
        }

        Instant now = Instant.now();
        target.setEmail("retired-" + targetId + RETIRED_EMAIL_DOMAIN);
        // Random and discarded at once: nobody, including this admin, will ever know it.
        target.setPasswordHash(passwordEncoder.encode(UUID.randomUUID() + UUID.randomUUID().toString()));
        target.setPhoneNumber(null);
        target.setPhoneVerified(false);
        target.getRoles().clear();
        target.setRole(User.DEFAULT_ROLE);
        target.clearSuspension();
        target.setStatus(User.STATUS_DELETED);
        target.setDeletedAt(now);
        target.setUpdatedAt(now);
        userRepository.save(target);

        // Ends every session now: no refresh token renews, and no unused reset link works. The
        // access token still in a browser stops at its next request, because
        // CurrentUserDetailsService refuses a DELETED account.
        refreshTokenService.revokeAllForUser(targetId);
        resetTokenRepository.markAllUnusedAsUsed(targetId, now);
        userAuthorityCache.evict(targetId);
        // A passkey is a way to sign in, and a retired account keeps none. Sign-in already refuses
        // a DELETED account; this removes the credential itself rather than relying on that alone.
        int passkeysRemoved = adminPasskeyService.removeAllFor(targetId);

        auditService.record(targetId, "ADMIN_ACCOUNT_RETIRED", "User", targetId,
                Map.of("actorId", actingAdminId.toString(), "self", Boolean.toString(targetId.equals(actingAdminId)),
                        "passkeysRemoved", Integer.toString(passkeysRemoved)));
        return toDto(target, actingAdminId);
    }

    private boolean anotherWorkingSuperAdminExists(UUID excludedId) {
        return userRepository.findActiveUsersWithRole(User.SUPER_ADMIN_ROLE, User.STATUS_ACTIVE).stream()
                .filter(u -> !u.getId().equals(excludedId))
                .filter(u -> User.SCOPE_ADMIN.equals(u.getAccountScope()))
                .anyMatch(u -> hasSignedIn(u.getId()));
    }

    private static boolean holdsSuperAdmin(User user) {
        return User.SUPER_ADMIN_ROLE.equals(user.getRole())
                || user.getRoles().stream().map(Role::getName).anyMatch(User.SUPER_ADMIN_ROLE::equals);
    }

    private boolean hasSignedIn(UUID userId) {
        return auditLogRepository.countByUserIdAndActionAndCreatedAtAfter(userId, SIGN_IN_ACTION, Instant.EPOCH) > 0;
    }

    private AdminMemberDto toDto(User user, UUID actingAdminId) {
        TreeSet<String> roleNames = new TreeSet<>();
        user.getRoles().forEach(r -> roleNames.add(r.getName()));
        // The legacy column is a live grant too (RoleService.revokeRole's own doc comment); USER
        // is the floor every account has and says nothing here.
        if (user.getRole() != null && !User.DEFAULT_ROLE.equals(user.getRole())) roleNames.add(user.getRole());
        String status = user.isDeleted() ? STATUS_RETIRED : user.getStatus();
        boolean hasPhone = user.getPhoneNumber() != null && !user.getPhoneNumber().isBlank();
        return new AdminMemberDto(
                user.getId(),
                user.getFullName(),
                user.getEmail(),
                List.copyOf(roleNames),
                status,
                user.isPhoneVerified(),
                hasPhone,
                user.isEmailVerified(),
                adminMfaService.isEnrolled(user.getId()),
                hasSignedIn(user.getId()),
                user.getCreatedAt(),
                user.isDeleted() ? user.getDeletedAt() : null,
                user.getId().equals(actingAdminId));
    }
}
