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
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/** The rules of the Admins page's add and retire (AdminTeamService). */
class AdminTeamServiceTest {

    private UserRepository userRepository;
    private AuthService authService;
    private RoleService roleService;
    private RefreshTokenService refreshTokenService;
    private PasswordResetTokenRepository resetTokenRepository;
    private AuditLogRepository auditLogRepository;
    private AuditService auditService;
    private UserAuthorityCache userAuthorityCache;
    private AdminTeamService service;
    private final AdminPasskeyService adminPasskeyService = mock(AdminPasskeyService.class);

    @BeforeEach
    void setUp() {
        userRepository = mock(UserRepository.class);
        authService = mock(AuthService.class);
        roleService = mock(RoleService.class);
        refreshTokenService = mock(RefreshTokenService.class);
        resetTokenRepository = mock(PasswordResetTokenRepository.class);
        auditLogRepository = mock(AuditLogRepository.class);
        auditService = mock(AuditService.class);
        userAuthorityCache = mock(UserAuthorityCache.class);
        PasswordEncoder encoder = mock(PasswordEncoder.class);
        when(encoder.encode(anyString())).thenReturn("encoded-random");
        when(userRepository.save(any(User.class))).thenAnswer(inv -> inv.getArgument(0));
        service = new AdminTeamService(userRepository, authService, roleService, mock(AdminMfaService.class),
                refreshTokenService, resetTokenRepository, auditLogRepository, auditService, userAuthorityCache, encoder,
                adminPasskeyService);
    }

    private User admin(String email, boolean superAdmin) {
        User user = new User();
        ReflectionTestUtils.setField(user, "id", UUID.randomUUID());
        user.setEmail(email);
        user.setFullName("Sample Admin");
        user.setAccountScope(User.SCOPE_ADMIN);
        user.setPhoneNumber("+910000000000");
        user.setPhoneVerified(true);
        if (superAdmin) {
            user.setRole(User.SUPER_ADMIN_ROLE);
            Role role = new Role();
            role.setName(User.SUPER_ADMIN_ROLE);
            user.getRoles().add(role);
        }
        when(userRepository.findById(user.getId())).thenReturn(Optional.of(user));
        return user;
    }

    private void signedIn(User user, boolean signedIn) {
        when(auditLogRepository.countByUserIdAndActionAndCreatedAtAfter(eq(user.getId()), eq("USER_LOGIN"), any(Instant.class)))
                .thenReturn(signedIn ? 1L : 0L);
    }

    private void activeSuperAdmins(User... users) {
        when(userRepository.findActiveUsersWithRole(User.SUPER_ADMIN_ROLE, User.STATUS_ACTIVE)).thenReturn(List.of(users));
    }

    @Test
    void retiringTheOnlySuperAdmin_isRefused() {
        User old = admin("old@example.com", true);
        activeSuperAdmins(old);

        assertThatThrownBy(() -> service.retire(old.getId(), old.getId()))
                .isInstanceOf(ApiException.class)
                .satisfies(e -> assertThat(((ApiException) e).getStatus()).isEqualTo(HttpStatus.CONFLICT));
        verify(userRepository, never()).save(any());
        verifyNoInteractions(refreshTokenService);
    }

    @Test
    void retiringASuperAdmin_whileTheOtherHasNeverSignedIn_isRefused() {
        User old = admin("old@example.com", true);
        User fresh = admin("new@example.com", true);
        signedIn(fresh, false);
        activeSuperAdmins(old, fresh);

        assertThatThrownBy(() -> service.retire(old.getId(), old.getId()))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("sign in at least once");
        verify(userRepository, never()).save(any());
    }

    /** A customer account holding the role name is not an administrator of this portal. */
    @Test
    void aCustomerAccountWithTheRoleName_doesNotCountAsAnotherSuperAdmin() {
        User old = admin("old@example.com", true);
        User customer = admin("customer@example.com", true);
        customer.setAccountScope(User.SCOPE_USER);
        signedIn(customer, true);
        activeSuperAdmins(old, customer);

        assertThatThrownBy(() -> service.retire(old.getId(), old.getId())).isInstanceOf(ApiException.class);
    }

    @Test
    void retiringYourself_onceAnotherSuperAdminHasSignedIn_releasesEmailAndPhoneAndEndsSessions() {
        User old = admin("old@example.com", true);
        User fresh = admin("new@example.com", true);
        signedIn(fresh, true);
        activeSuperAdmins(old, fresh);

        AdminMemberDto result = service.retire(old.getId(), old.getId());

        assertThat(result.status()).isEqualTo(AdminTeamService.STATUS_RETIRED);
        assertThat(result.you()).isTrue();
        assertThat(old.getStatus()).isEqualTo(User.STATUS_DELETED);
        assertThat(old.getDeletedAt()).isNotNull();
        assertThat(old.getEmail()).isEqualTo("retired-" + old.getId() + "@retired-admin.finora.invalid");
        assertThat(old.getPhoneNumber()).isNull();
        assertThat(old.isPhoneVerified()).isFalse();
        assertThat(old.getRoles()).isEmpty();
        assertThat(old.getRole()).isEqualTo(User.DEFAULT_ROLE);
        assertThat(old.getPasswordHash()).isEqualTo("encoded-random");
        // The name stays, so the history still shows who acted.
        assertThat(old.getFullName()).isEqualTo("Sample Admin");
        verify(refreshTokenService).revokeAllForUser(old.getId());
        verify(resetTokenRepository).markAllUnusedAsUsed(eq(old.getId()), any(Instant.class));
        verify(userAuthorityCache).evict(old.getId());
        verify(auditService).record(eq(old.getId()), eq("ADMIN_ACCOUNT_RETIRED"), eq("User"), eq(old.getId()), any());
    }

    /** An admin without SUPER_ADMIN leaves no gap: no other Super Admin is needed. */
    @Test
    void retiringAnAdminWithoutSuperAdmin_needsNoOtherSuperAdmin() {
        User actor = admin("actor@example.com", true);
        User support = admin("support@example.com", false);
        activeSuperAdmins(actor);

        service.retire(actor.getId(), support.getId());

        assertThat(support.isDeleted()).isTrue();
    }

    @Test
    void aCustomerAccount_cannotBeRetiredHere() {
        User actor = admin("actor@example.com", true);
        User customer = admin("customer@example.com", false);
        customer.setAccountScope(User.SCOPE_USER);

        assertThatThrownBy(() -> service.retire(actor.getId(), customer.getId()))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("customer account");
    }

    @Test
    void anAlreadyRetiredAccount_isAConflict() {
        User actor = admin("actor@example.com", true);
        User gone = admin("gone@example.com", false);
        gone.setStatus(User.STATUS_DELETED);

        assertThatThrownBy(() -> service.retire(actor.getId(), gone.getId()))
                .isInstanceOf(ApiException.class)
                .satisfies(e -> assertThat(((ApiException) e).getStatus()).isEqualTo(HttpStatus.CONFLICT));
    }

    @Test
    void theSetupAccount_cannotBeRetiredHere() {
        User actor = admin("actor@example.com", true);
        User bootstrap = admin(BootstrapService.BOOTSTRAP_IDENTIFIER, false);

        assertThatThrownBy(() -> service.retire(actor.getId(), bootstrap.getId())).isInstanceOf(ApiException.class);
    }

    @Test
    void list_leavesOutTheSetupAccount_andPutsRetiredAccountsLast() {
        User actor = admin("actor@example.com", true);
        User retired = admin("retired@example.com", false);
        retired.setStatus(User.STATUS_DELETED);
        User bootstrap = admin(BootstrapService.BOOTSTRAP_IDENTIFIER, false);
        User support = admin("support@example.com", false);
        when(userRepository.findByAccountScopeOrderByCreatedAtAsc(User.SCOPE_ADMIN))
                .thenReturn(List.of(retired, actor, bootstrap, support));

        List<AdminMemberDto> rows = service.list(actor.getId());

        assertThat(rows).extracting(AdminMemberDto::email)
                .containsExactly("actor@example.com", "support@example.com", "retired@example.com");
        assertThat(rows.get(0).you()).isTrue();
        assertThat(rows.get(0).roleNames()).containsExactly(User.SUPER_ADMIN_ROLE);
        assertThat(rows.get(2).status()).isEqualTo(AdminTeamService.STATUS_RETIRED);
    }

    @Test
    void add_createsTheAccount_thenGrantsTheRoleThroughRoleService() {
        User actor = admin("actor@example.com", true);
        User created = admin("new@example.com", false);
        created.setPhoneNumber(null);
        when(authService.adminCreateAdminAccount("new@example.com", "New Admin", "a-long-password", actor.getId()))
                .thenReturn(created);

        AdminMemberDto dto = service.add(actor.getId(),
                new AddAdminRequest("new@example.com", "New Admin", " SUPER_ADMIN ", "a-long-password"));

        verify(roleService).assignRole(actor.getId(), created.getId(), "SUPER_ADMIN");
        assertThat(dto.hasPhone()).isFalse();
        assertThat(dto.you()).isFalse();
    }

    @Test
    void add_refusesFirstRunSetupsOwnRole_beforeMakingAnyAccount() {
        User actor = admin("actor@example.com", true);

        assertThatThrownBy(() -> service.add(actor.getId(),
                new AddAdminRequest("new@example.com", "New Admin", " bootstrap_admin ", "a-long-password")))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("first-run setup only");
        org.mockito.Mockito.verifyNoInteractions(authService, roleService);
    }

    @Test
    void retire_takesTheSuperAdminLock_beforeReadingAnything() {
        User old = admin("old@example.com", true);
        User other = admin("other@example.com", true);
        activeSuperAdmins(old, other);
        signedIn(other, true);

        service.retire(old.getId(), old.getId());

        org.mockito.InOrder order = org.mockito.Mockito.inOrder(userRepository);
        order.verify(userRepository).lockSuperAdminChanges();
        order.verify(userRepository).findById(old.getId());
        order.verify(userRepository).findActiveUsersWithRole(User.SUPER_ADMIN_ROLE, User.STATUS_ACTIVE);
    }

    @Test
    void retire_removesTheAccountsPasskeys() {
        User old = admin("old@example.com", true);
        User other = admin("other@example.com", true);
        activeSuperAdmins(old, other);
        signedIn(other, true);

        service.retire(old.getId(), old.getId());

        org.mockito.Mockito.verify(adminPasskeyService).removeAllFor(old.getId());
    }

    @Test
    void addRequest_neverPrintsThePassword() {
        AddAdminRequest request = new AddAdminRequest("a@example.com", "A Person", "SUPER_ADMIN", "secret-value-123");
        assertThat(request.toString()).doesNotContain("secret-value-123");
    }
}
