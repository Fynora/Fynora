package com.finora.service;

import com.finora.activation.ReportingDay;
import com.finora.dto.AdminDtos.MerchantCatalogDto;
import com.finora.dto.AdminDtos.MerchantCatalogFilter;
import com.finora.dto.AdminDtos.MerchantCatalogRowDto;
import com.finora.dto.AdminDtos.MerchantCatalogSort;
import com.finora.dto.AdminDtos.MerchantCatalogSummaryDto;
import com.finora.dto.PagedResponse;
import com.finora.exception.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * The admin Merchant Intelligence catalog: which merchants customers actually buy from. There is no
 * shared merchant table -- every customer has private merchant rows, and every new account is given
 * the same starter merchants (MerchantSeedService) -- so counting merchant rows counts sign-ups.
 * This counts purchases instead and groups customers' rows by name, ignoring case and outer spaces.
 *
 * <p>All the counting, grouping, filtering, sorting and paging is one SQL statement
 * (MerchantCatalogQuery), so only one page reaches the server however large the merchant table
 * grows. The one exception is the starter-merchant filter, which lists at most the starter names
 * (MerchantSeedService), some of which may have no merchant rows at all.
 *
 * <p>A name fewer than {@link #MIN_CUSTOMERS} customers bought from is not listed, only counted: it
 * can be a person paid by UPI rather than a shop.
 */
@Service
public class AdminMerchantStatsService {

    static final int MIN_CUSTOMERS = 3;
    static final int MAX_PAGE_SIZE = 100;
    /** The share still to sort at which a name needs a rule: the dashboard's own warning line. */
    static final double NEEDS_SORTING_PCT = DashboardService.CATEGORY_REVIEW_SPEND_WARNING_THRESHOLD_PCT;

    private static final Set<String> STARTER_KEYS = new LinkedHashSet<>();
    static {
        MerchantSeedService.curatedMerchants().forEach(name -> STARTER_KEYS.add(key(name)));
    }

    private final MerchantCatalogQuery query;
    private final ReportingDay reportingDay;

    public AdminMerchantStatsService(MerchantCatalogQuery query, ReportingDay reportingDay) {
        this.query = query;
        this.reportingDay = reportingDay;
    }

    public MerchantCatalogDto catalog(MerchantCatalogFilter filter, MerchantCatalogSort sort, String q, int page, int size) {
        if (page < 0) throw new ApiException(HttpStatus.BAD_REQUEST, "page must be 0 or more");
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "size must be between 1 and " + MAX_PAGE_SIZE);
        }
        LocalDate today = reportingDay.today();
        Instant monthStart = today.withDayOfMonth(1).atStartOfDay(reportingDay.zone()).toInstant();

        boolean starters = filter == MerchantCatalogFilter.STARTER_UNUSED;
        MerchantCatalogQuery.Result result = query.run(filter, sort, q, today, monthStart, MIN_CUSTOMERS,
                NEEDS_SORTING_PCT, STARTER_KEYS,
                starters ? STARTER_KEYS.size() : size, starters ? 0 : (long) page * size);
        MerchantCatalogQuery.Summary s = result.summary();
        MerchantCatalogSummaryDto summary = new MerchantCatalogSummaryDto(s.namesInUse(), s.newThisMonth(),
                s.unconfirmedInUse(), s.merchantsInUse(), STARTER_KEYS.size() - s.startersInUse(), STARTER_KEYS.size());

        PagedResponse<MerchantCatalogRowDto> rows = starters
                ? unusedStarters(result.rows(), q, page, size)
                : new PagedResponse<>(result.rows().stream().map(AdminMerchantStatsService::toDto).toList(), page, size,
                        result.total(), pages(result.total(), size));
        return new MerchantCatalogDto(summary, rows, MIN_CUSTOMERS, s.hidden(), NEEDS_SORTING_PCT);
    }

    private static MerchantCatalogRowDto toDto(MerchantCatalogQuery.Row r) {
        return new MerchantCatalogRowDto(r.name(), r.customers(), r.purchases(), r.toSort(), r.lastSeen(),
                r.spellings(), STARTER_KEYS.contains(r.key()));
    }

    /** The starter merchants nobody has bought from, under their starter spelling; at most the
     *  starter list, so filtered, sorted and paged here. Every figure is zero, so whichever sort was
     *  asked for, the catalog's own tie-break puts them by name, A to Z (see {@code MerchantCatalogSort}). */
    private static PagedResponse<MerchantCatalogRowDto> unusedStarters(List<MerchantCatalogQuery.Row> starterRows,
                                                                       String q, int page, int size) {
        Map<String, MerchantCatalogQuery.Row> byKey = new HashMap<>();
        starterRows.forEach(r -> byKey.put(r.key(), r));
        String needle = q == null || q.isBlank() ? null : q.trim().toLowerCase(Locale.ROOT);
        List<MerchantCatalogRowDto> unused = new ArrayList<>();
        for (String starter : MerchantSeedService.curatedMerchants()) {
            MerchantCatalogQuery.Row r = byKey.get(key(starter));
            if (r != null && r.purchases() > 0) continue;
            if (needle != null && !starter.toLowerCase(Locale.ROOT).contains(needle)) continue;
            unused.add(new MerchantCatalogRowDto(starter, 0, 0, 0, null, r == null ? 1 : r.spellings(), true));
        }
        unused.sort(Comparator.comparing(r -> r.name().toLowerCase(Locale.ROOT)));
        int from = (int) Math.min((long) page * size, unused.size());
        int to = Math.min(from + size, unused.size());
        return new PagedResponse<>(unused.subList(from, to), page, size, unused.size(), pages(unused.size(), size));
    }

    private static int pages(long total, int size) {
        return (int) ((total + size - 1) / size);
    }

    static String key(String name) {
        return name.trim().toLowerCase(Locale.ROOT);
    }
}
