package com.finora.service;

import com.finora.activation.ReportingDay;
import com.finora.dto.AdminDtos.MerchantCatalogDto;
import com.finora.dto.AdminDtos.MerchantCatalogFilter;
import com.finora.dto.AdminDtos.MerchantCatalogRowDto;
import com.finora.dto.AdminDtos.MerchantCatalogSort;
import com.finora.dto.AdminDtos.MerchantCatalogSummaryDto;
import com.finora.dto.PagedResponse;
import com.finora.entity.Merchant;
import com.finora.entity.Transaction;
import com.finora.entity.TransactionRelationship;
import com.finora.exception.ApiException;
import com.finora.repository.MerchantRepository;
import com.finora.repository.TransactionRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * The admin Merchant Intelligence catalog: which merchants customers actually buy from. There is no
 * shared merchant table -- every customer has private merchant rows, and every new account is given
 * the same starter merchants (MerchantSeedService) -- so counting merchant rows counts sign-ups.
 * This counts purchases instead (TransactionRepository.purchasesByMerchant) and groups customers'
 * rows by name, ignoring case and outer spaces.
 *
 * <p>A name fewer than {@link #MIN_CUSTOMERS} customers bought from is not listed (many are people
 * paid by UPI), only counted. Two grouped queries, then grouping, filtering and paging in memory:
 * fine at today's few thousand merchant rows.
 */
@Service
public class AdminMerchantStatsService {

    static final int MIN_CUSTOMERS = 3;
    static final int MAX_PAGE_SIZE = 100;
    /** The share still to sort at which a name needs a rule: the dashboard's own warning line. */
    static final double NEEDS_SORTING_PCT = DashboardService.CATEGORY_REVIEW_SPEND_WARNING_THRESHOLD_PCT;

    private static final Set<String> STARTER_KEYS = new HashSet<>();
    static {
        MerchantSeedService.curatedMerchants().forEach(name -> STARTER_KEYS.add(key(name)));
    }

    private final MerchantRepository merchantRepository;
    private final TransactionRepository transactionRepository;
    private final ReportingDay reportingDay;

    public AdminMerchantStatsService(MerchantRepository merchantRepository,
                                     TransactionRepository transactionRepository,
                                     ReportingDay reportingDay) {
        this.merchantRepository = merchantRepository;
        this.transactionRepository = transactionRepository;
        this.reportingDay = reportingDay;
    }

    private record Purchases(long count, long toSort, LocalDate lastSeen) {}

    /** One name across customers' merchant rows. */
    private static final class Name {
        final Map<String, Integer> spellings = new HashMap<>();
        final Set<UUID> customers = new HashSet<>();
        long purchases;
        long toSort;
        LocalDate lastSeen;
        Instant firstSeen;

        /** The spelling most customers buy under; alphabetical on a tie, so it never flickers. */
        String shown() {
            return spellings.entrySet().stream()
                    .min(Map.Entry.<String, Integer>comparingByValue().reversed().thenComparing(Map.Entry.comparingByKey()))
                    .orElseThrow().getKey();
        }

        double toSortPct() {
            return purchases == 0 ? 0 : 100.0 * toSort / purchases;
        }
    }

    @Transactional(readOnly = true)
    public MerchantCatalogDto catalog(MerchantCatalogFilter filter, MerchantCatalogSort sort, String q, int page, int size) {
        if (page < 0) throw new ApiException(HttpStatus.BAD_REQUEST, "page must be 0 or more");
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "size must be between 1 and " + MAX_PAGE_SIZE);
        }
        LocalDate today = reportingDay.today();
        Instant monthStart = today.withDayOfMonth(1).atStartOfDay(reportingDay.zone()).toInstant();

        Map<UUID, Purchases> purchases = new HashMap<>();
        for (Object[] row : transactionRepository.purchasesByMerchant(Transaction.Type.EXPENSE,
                Transaction.ReconciliationStatus.SUPERSEDED, today,
                TransactionRelationship.RelationshipType.CC_PAYMENT, TransactionRelationship.Status.REJECTED)) {
            purchases.put((UUID) row[0], new Purchases(((Number) row[1]).longValue(), ((Number) row[2]).longValue(),
                    (LocalDate) row[3]));
        }

        Map<String, Name> names = new LinkedHashMap<>();
        long merchantsInUse = 0;
        long unconfirmedInUse = 0;
        for (Object[] row : merchantRepository.customerMerchantRows()) {
            UUID merchantId = (UUID) row[0];
            UUID customer = (UUID) row[1];
            String spelling = ((String) row[2]).trim();
            Merchant.Lifecycle lifecycle = (Merchant.Lifecycle) row[3];
            Instant createdAt = (Instant) row[4];

            Name name = names.computeIfAbsent(key(spelling), k -> new Name());
            if (name.firstSeen == null || createdAt.isBefore(name.firstSeen)) name.firstSeen = createdAt;
            Purchases p = purchases.get(merchantId);
            if (p == null || p.count() == 0) {
                // A spelling nobody buys under still names the merchant when nobody buys under any.
                name.spellings.putIfAbsent(spelling, 0);
                continue;
            }
            name.spellings.merge(spelling, 1, Integer::sum);
            name.customers.add(customer);
            name.purchases += p.count();
            name.toSort += p.toSort();
            if (name.lastSeen == null || p.lastSeen().isAfter(name.lastSeen)) name.lastSeen = p.lastSeen();
            merchantsInUse++;
            if (lifecycle != Merchant.Lifecycle.APPROVED) unconfirmedInUse++;
        }

        long namesInUse = 0;
        long newThisMonth = 0;
        long hidden = 0;
        for (Name n : names.values()) {
            if (n.purchases == 0) continue;
            namesInUse++;
            if (!n.firstSeen.isBefore(monthStart)) newThisMonth++;
            if (n.customers.size() < MIN_CUSTOMERS) hidden++;
        }
        long starterUnused = STARTER_KEYS.stream()
                .filter(k -> !names.containsKey(k) || names.get(k).purchases == 0).count();
        MerchantCatalogSummaryDto summary = new MerchantCatalogSummaryDto(namesInUse, newThisMonth, unconfirmedInUse,
                merchantsInUse, starterUnused, STARTER_KEYS.size());

        String needle = q == null || q.isBlank() ? null : q.trim().toLowerCase(Locale.ROOT);
        List<MerchantCatalogRowDto> listed = new ArrayList<>();
        if (filter == MerchantCatalogFilter.STARTER_UNUSED) {
            for (String starter : MerchantSeedService.curatedMerchants()) {
                Name n = names.get(key(starter));
                if (n != null && n.purchases > 0) continue;
                listed.add(new MerchantCatalogRowDto(starter, 0, 0, 0, null, n == null ? 1 : n.spellings.size(), true));
            }
        } else {
            names.forEach((k, n) -> {
                if (n.customers.size() < MIN_CUSTOMERS) return;
                if (filter == MerchantCatalogFilter.NEEDS_SORTING && n.toSortPct() < NEEDS_SORTING_PCT) return;
                if (filter == MerchantCatalogFilter.NEW_THIS_MONTH && n.firstSeen.isBefore(monthStart)) return;
                listed.add(new MerchantCatalogRowDto(n.shown(), n.customers.size(), n.purchases, n.toSort,
                        n.lastSeen, n.spellings.size(), STARTER_KEYS.contains(k)));
            });
        }
        List<MerchantCatalogRowDto> matching = listed.stream()
                .filter(r -> needle == null || r.name().toLowerCase(Locale.ROOT).contains(needle))
                .sorted(order(sort))
                .toList();

        int from = (int) Math.min((long) page * size, matching.size());
        int to = Math.min(from + size, matching.size());
        int totalPages = (int) Math.ceil(matching.size() / (double) size);
        PagedResponse<MerchantCatalogRowDto> rows = new PagedResponse<>(matching.subList(from, to), page, size,
                matching.size(), totalPages);
        return new MerchantCatalogDto(summary, rows, MIN_CUSTOMERS, hidden, NEEDS_SORTING_PCT);
    }

    private static Comparator<MerchantCatalogRowDto> order(MerchantCatalogSort sort) {
        Comparator<MerchantCatalogRowDto> byName = Comparator.comparing(r -> r.name().toLowerCase(Locale.ROOT));
        Comparator<MerchantCatalogRowDto> first = switch (sort) {
            case CUSTOMERS -> Comparator.comparingLong(MerchantCatalogRowDto::customers).reversed();
            case PURCHASES -> Comparator.comparingLong(MerchantCatalogRowDto::purchases).reversed();
            case TO_SORT -> Comparator.comparingDouble(AdminMerchantStatsService::toSortShare).reversed();
            case LAST_SEEN -> Comparator.comparing(MerchantCatalogRowDto::lastSeen,
                    Comparator.nullsLast(Comparator.reverseOrder()));
            case NAME -> byName;
        };
        return first.thenComparing(byName);
    }

    private static double toSortShare(MerchantCatalogRowDto r) {
        return r.purchases() == 0 ? 0 : (double) r.toSortPurchases() / r.purchases();
    }

    static String key(String name) {
        return name.trim().toLowerCase(Locale.ROOT);
    }
}
