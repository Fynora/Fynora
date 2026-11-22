package com.finora.service;

import com.finora.dto.AdminDtos.PlatformStatsDto;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** overview() reads every figure from DashboardCustomerCounts (customers only: staff and internal
 *  accounts left out -- proved against Postgres in DashboardCustomerCountsIT). activeUsers is
 *  counted directly via status ACTIVE, never derived as totalUsers - suspendedUsers: V87 added
 *  DEACTIVATED, and the subtraction would count every non-suspended, non-active account as active. */
class AdminStatsServiceTest {

    private DashboardCustomerCounts customerCounts;
    private com.finora.repository.SignupAttributionRepository signupAttributionRepository;
    private AdminStatsService service;

    @BeforeEach
    void setUp() {
        customerCounts = mock(DashboardCustomerCounts.class);
        signupAttributionRepository = mock(com.finora.repository.SignupAttributionRepository.class);
        service = new AdminStatsService(customerCounts, signupAttributionRepository);
    }

    @Test
    void overview_readsEveryFigureFromTheCustomerOnlyCounts() {
        when(customerCounts.customers()).thenReturn(9L);
        when(customerCounts.customersWithStatus("ACTIVE")).thenReturn(7L);
        when(customerCounts.customersWithStatus("SUSPENDED")).thenReturn(1L);
        when(customerCounts.customerAccounts()).thenReturn(12L);
        when(customerCounts.customerTransactions()).thenReturn(300L);
        when(customerCounts.customerImports()).thenReturn(20L);

        PlatformStatsDto dto = service.overview();

        assertThat(dto.totalUsers()).isEqualTo(9L);
        assertThat(dto.activeUsers()).isEqualTo(7L);
        assertThat(dto.suspendedUsers()).isEqualTo(1L);
        assertThat(dto.totalAccounts()).isEqualTo(12L);
        assertThat(dto.totalTransactions()).isEqualTo(300L);
        assertThat(dto.totalStatementImports()).isEqualTo(20L);
    }

    /** A deactivated account is neither ACTIVE nor SUSPENDED; a derived count would call it active. */
    @Test
    void overview_doesNotCountADeactivatedAccountAsActive() {
        when(customerCounts.customers()).thenReturn(3L);
        when(customerCounts.customersWithStatus("SUSPENDED")).thenReturn(1L);
        when(customerCounts.customersWithStatus("ACTIVE")).thenReturn(1L);

        assertThat(service.overview().activeUsers()).isEqualTo(1L);
    }

    @Test
    void overview_countsNewUsersOverTheLast7And30Days() {
        when(customerCounts.customersCreatedBetween(any(), any())).thenAnswer(inv -> {
            java.time.Instant from = inv.getArgument(0);
            java.time.Instant to = inv.getArgument(1);
            return java.time.Duration.between(from, to).toDays() == 7 ? 4L : 11L;
        });

        PlatformStatsDto dto = service.overview();

        assertThat(dto.newUsersLast7Days()).isEqualTo(4L);
        assertThat(dto.newUsersLast30Days()).isEqualTo(11L);
    }

    /** V286: the sign-ups-by-source list is the repository's grouped count, excluding the
     *  bootstrap account the same way overview() does, in the order the query returns. */
    @Test
    void signupSources_mapsTheGroupedCount_excludingTheBootstrapAccount() {
        var instagram = mock(com.finora.repository.SignupAttributionRepository.SourceCount.class);
        when(instagram.getSource()).thenReturn("instagram");
        when(instagram.getUsers()).thenReturn(7L);
        var direct = mock(com.finora.repository.SignupAttributionRepository.SourceCount.class);
        when(direct.getSource()).thenReturn("direct");
        when(direct.getUsers()).thenReturn(2L);
        when(signupAttributionRepository.countBySource(BootstrapService.BOOTSTRAP_IDENTIFIER))
                .thenReturn(java.util.List.of(instagram, direct));

        var rows = service.signupSources();

        assertThat(rows).containsExactly(
                new com.finora.dto.AdminDtos.SignupSourceCountDto("instagram", 7L),
                new com.finora.dto.AdminDtos.SignupSourceCountDto("direct", 2L));
    }

    /** A tag that looks like contact details is never shown; such lines are added together. */
    @Test
    void signupSources_withholdsContactLikeTagsAndMergesThem() {
        var email = mock(com.finora.repository.SignupAttributionRepository.SourceCount.class);
        when(email.getSource()).thenReturn("someone@example.com");
        when(email.getUsers()).thenReturn(1L);
        var phone = mock(com.finora.repository.SignupAttributionRepository.SourceCount.class);
        when(phone.getSource()).thenReturn("100000000001");
        when(phone.getUsers()).thenReturn(1L);
        var reel = mock(com.finora.repository.SignupAttributionRepository.SourceCount.class);
        when(reel.getSource()).thenReturn("reel");
        when(reel.getUsers()).thenReturn(3L);
        when(signupAttributionRepository.countBySource(BootstrapService.BOOTSTRAP_IDENTIFIER))
                .thenReturn(java.util.List.of(reel, email, phone));

        var rows = service.signupSources();

        assertThat(rows).containsExactly(
                new com.finora.dto.AdminDtos.SignupSourceCountDto("reel", 3L),
                new com.finora.dto.AdminDtos.SignupSourceCountDto(com.finora.activation.SignupSources.WITHHELD_UTM, 2L));
    }
}
