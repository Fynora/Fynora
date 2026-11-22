package com.finora.service;

import com.finora.dto.AdminDtos.PlatformStatsDto;
import com.finora.dto.AdminDtos.SignupSourceCountDto;
import com.finora.repository.SignupAttributionRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.temporal.ChronoUnit;

/**
 * Aggregate, platform-wide counts for the admin Dashboard (frontend-admin/) -- deliberately just
 * COUNT queries against existing repositories, not a new reporting/analytics subsystem. Every
 * number here is a point-in-time snapshot computed on request, not cached or pre-aggregated:
 * these are simple indexed counts (user count, status count, date-threshold count), cheap enough
 * to run live at the traffic this platform sees today. Gated by PLATFORM_STATS_VIEW -- see
 * V24__admin_platform_stats_permission.sql.
 */
@Service
public class AdminStatsService {

    private final DashboardCustomerCounts customerCounts;
    private final SignupAttributionRepository signupAttributionRepository;

    public AdminStatsService(DashboardCustomerCounts customerCounts,
                              SignupAttributionRepository signupAttributionRepository) {
        this.customerCounts = customerCounts;
        this.signupAttributionRepository = signupAttributionRepository;
    }

    /**
     * V286: sign-ups by source, excluding the bootstrap account the same way overview() does
     * (internal, ADMIN-scope and deleted accounts are left out in the query itself). A tag that
     * looks like contact details is shown withheld, as on the activation page, and the withheld
     * lines are added together; the list stays largest first.
     */
    @Transactional(readOnly = true)
    public java.util.List<SignupSourceCountDto> signupSources() {
        java.util.Map<String, Long> merged = new java.util.LinkedHashMap<>();
        for (var row : signupAttributionRepository.countBySource(BootstrapService.BOOTSTRAP_IDENTIFIER)) {
            merged.merge(com.finora.activation.SignupSources.displayableUtm(row.getSource()), row.getUsers(), Long::sum);
        }
        return merged.entrySet().stream()
                .map(e -> new SignupSourceCountDto(e.getKey(), e.getValue()))
                .sorted(java.util.Comparator.comparingLong(SignupSourceCountDto::users).reversed()
                        .thenComparing(SignupSourceCountDto::source))
                .toList();
    }

    /** Lifetime totals on the admin home. Customers only (DashboardCustomerCounts), so staff and
     *  accounts marked internal are left out, the same rule as the rest of the home page. */
    @Transactional(readOnly = true)
    public PlatformStatsDto overview() {
        Instant now = Instant.now();
        return new PlatformStatsDto(
                customerCounts.customers(),
                customerCounts.customersWithStatus("ACTIVE"),
                customerCounts.customersWithStatus("SUSPENDED"),
                customerCounts.customersCreatedBetween(now.minus(7, ChronoUnit.DAYS), now),
                customerCounts.customersCreatedBetween(now.minus(30, ChronoUnit.DAYS), now),
                customerCounts.customerAccounts(),
                customerCounts.customerTransactions(),
                customerCounts.customerImports()
        );
    }
}
