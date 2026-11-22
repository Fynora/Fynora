package com.finora.service;

import com.finora.activation.ReportingDay;
import com.finora.dto.AdminDtos.MerchantCatalogDto;
import com.finora.dto.AdminDtos.MerchantCatalogFilter;
import com.finora.dto.AdminDtos.MerchantCatalogRowDto;
import com.finora.dto.AdminDtos.MerchantCatalogSort;
import com.finora.entity.Merchant;
import com.finora.exception.ApiException;
import com.finora.repository.MerchantRepository;
import com.finora.repository.TransactionRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** The admin merchant catalog: what is done with customers' merchant rows and their purchase counts.
 *  The SQL (what counts as a purchase) is run by AdminMerchantStatsControllerIT. */
class AdminMerchantStatsServiceTest {

    private static final ZoneId IST = ZoneId.of("Asia/Kolkata");
    private static final LocalDate TODAY = LocalDate.of(2026, 11, 22);
    private static final Instant LAST_MONTH = Instant.parse("2026-10-10T00:00:00Z");
    // 1 Nov 00:30 IST is still 31 Oct in UTC: it must count as this month.
    private static final Instant EARLY_NOVEMBER_IST = Instant.parse("2026-10-31T19:00:00Z");

    private final List<Object[]> merchantRows = new ArrayList<>();
    private final List<Object[]> purchaseRows = new ArrayList<>();
    private AdminMerchantStatsService service;

    private final UUID a = UUID.randomUUID();
    private final UUID b = UUID.randomUUID();
    private final UUID c = UUID.randomUUID();
    private final UUID d = UUID.randomUUID();

    @BeforeEach
    void setUp() {
        MerchantRepository merchantRepository = mock(MerchantRepository.class);
        TransactionRepository transactionRepository = mock(TransactionRepository.class);
        ReportingDay reportingDay = mock(ReportingDay.class);
        when(reportingDay.today()).thenReturn(TODAY);
        when(reportingDay.zone()).thenReturn(IST);
        when(merchantRepository.customerMerchantRows()).thenReturn(merchantRows);
        when(transactionRepository.purchasesByMerchant(any(), any(), any(), any(), any())).thenReturn(purchaseRows);
        service = new AdminMerchantStatsService(merchantRepository, transactionRepository, reportingDay);
    }

    /** One customer's merchant row; with purchases > 0 it also gets a purchase row. */
    private void merchant(UUID customer, String name, Merchant.Lifecycle lifecycle, Instant created,
                          long purchases, long toSort, LocalDate lastSeen) {
        UUID id = UUID.randomUUID();
        merchantRows.add(new Object[]{id, customer, name, lifecycle, created});
        if (purchases > 0) purchaseRows.add(new Object[]{id, purchases, toSort, lastSeen});
    }

    private void bought(UUID customer, String name, long purchases, long toSort) {
        merchant(customer, name, Merchant.Lifecycle.APPROVED, LAST_MONTH, purchases, toSort, TODAY.minusDays(1));
    }

    private MerchantCatalogDto inUse() {
        return service.catalog(MerchantCatalogFilter.IN_USE, MerchantCatalogSort.CUSTOMERS, null, 0, 25);
    }

    private static MerchantCatalogRowDto row(MerchantCatalogDto dto, String name) {
        return dto.rows().content().stream().filter(r -> r.name().equals(name)).findFirst().orElseThrow();
    }

    @Test
    void aStarterMerchantEveryoneHoldsButNobodyBuysFromIsNotInUse() {
        for (UUID customer : List.of(a, b, c, d)) merchant(customer, "Swiggy", Merchant.Lifecycle.APPROVED, LAST_MONTH, 0, 0, null);
        for (UUID customer : List.of(a, b, c)) bought(customer, "Jio Recharge", 2, 1);

        MerchantCatalogDto dto = inUse();

        assertThat(dto.rows().content()).extracting(MerchantCatalogRowDto::name).containsExactly("Jio Recharge");
        assertThat(dto.summary().namesInUse()).isEqualTo(1);
        assertThat(dto.summary().starterUnused()).isEqualTo(dto.summary().starterTotal());
    }

    @Test
    void namesDifferingInCaseAreOneRowWithTheirSpellingsCountedAndTheCommonestShown() {
        bought(a, "Swiggy Instamart", 3, 0);
        bought(b, "SWIGGY INSTAMART ", 2, 0);
        bought(c, "Swiggy Instamart", 1, 1);

        MerchantCatalogRowDto r = row(inUse(), "Swiggy Instamart");

        assertThat(r.customers()).isEqualTo(3);
        assertThat(r.purchases()).isEqualTo(6);
        assertThat(r.toSortPurchases()).isEqualTo(1);
        assertThat(r.spellings()).isEqualTo(2);
        assertThat(r.starter()).isFalse();
    }

    @Test
    void aNameFewerThanThreeCustomersBoughtFromIsCountedButNotListedOrSearchable() {
        bought(a, "Asha Kumari", 5, 5);
        bought(b, "Asha Kumari", 1, 1);
        for (UUID customer : List.of(a, b, c)) bought(customer, "Amazon", 1, 0);

        MerchantCatalogDto dto = service.catalog(MerchantCatalogFilter.IN_USE, MerchantCatalogSort.NAME, "asha", 0, 25);

        assertThat(dto.rows().content()).isEmpty();
        assertThat(dto.hiddenNames()).isEqualTo(1);
        assertThat(dto.summary().namesInUse()).isEqualTo(2);
    }

    @Test
    void needsSortingListsNamesAtOrAboveTwentyPercentStillToSort() {
        for (UUID customer : List.of(a, b, c)) bought(customer, "Exactly", 5, 1);   // 3 of 15 = 20%
        for (UUID customer : List.of(a, b, c)) bought(customer, "Below", 6, 1);     // 3 of 18 < 20%

        MerchantCatalogDto dto = service.catalog(MerchantCatalogFilter.NEEDS_SORTING, MerchantCatalogSort.CUSTOMERS, null, 0, 25);

        assertThat(dto.rows().content()).extracting(MerchantCatalogRowDto::name).containsExactly("Exactly");
        assertThat(dto.needsSortingPct()).isEqualTo(20.0);
    }

    @Test
    void newThisMonthUsesTheReportingZonesMonthAndTheEarliestRow() {
        merchant(a, "Fresh", Merchant.Lifecycle.TEMPORARY, EARLY_NOVEMBER_IST, 1, 0, TODAY);
        merchant(b, "Fresh", Merchant.Lifecycle.TEMPORARY, EARLY_NOVEMBER_IST, 1, 0, TODAY);
        merchant(c, "Fresh", Merchant.Lifecycle.APPROVED, EARLY_NOVEMBER_IST, 1, 0, TODAY);
        for (UUID customer : List.of(a, b, c)) bought(customer, "Old", 1, 0);
        merchant(d, "Old", Merchant.Lifecycle.APPROVED, EARLY_NOVEMBER_IST, 1, 0, TODAY);

        MerchantCatalogDto dto = service.catalog(MerchantCatalogFilter.NEW_THIS_MONTH, MerchantCatalogSort.CUSTOMERS, null, 0, 25);

        assertThat(dto.rows().content()).extracting(MerchantCatalogRowDto::name).containsExactly("Fresh");
        assertThat(dto.summary().newThisMonth()).isEqualTo(1);
        assertThat(dto.summary().unconfirmedInUse()).isEqualTo(2);
        assertThat(dto.summary().merchantsInUse()).isEqualTo(7);
    }

    @Test
    void starterNeverUsedListsTheStarterMerchantsNobodyBuysFrom() {
        for (UUID customer : List.of(a, b, c)) bought(customer, "swiggy", 1, 0);

        MerchantCatalogDto dto = service.catalog(MerchantCatalogFilter.STARTER_UNUSED, MerchantCatalogSort.NAME, null, 0, 100);

        List<String> names = dto.rows().content().stream().map(MerchantCatalogRowDto::name).toList();
        assertThat(names).doesNotContain("Swiggy").contains("Zomato", "Netmeds");
        assertThat(names).hasSize(MerchantSeedService.curatedMerchants().size() - 1);
        assertThat(dto.rows().content()).allMatch(r -> r.starter() && r.customers() == 0 && r.lastSeen() == null);
        assertThat(dto.summary().starterUnused()).isEqualTo(names.size());
    }

    @Test
    void sortsByEachColumnWithNameBreakingTies() {
        for (UUID customer : List.of(a, b, c, d)) merchant(customer, "Wide", Merchant.Lifecycle.APPROVED, LAST_MONTH, 1, 0, TODAY.minusDays(9));
        for (UUID customer : List.of(a, b, c)) merchant(customer, "Busy", Merchant.Lifecycle.APPROVED, LAST_MONTH, 10, 1, TODAY.minusDays(5));
        for (UUID customer : List.of(a, b, c)) merchant(customer, "Messy", Merchant.Lifecycle.APPROVED, LAST_MONTH, 2, 2, TODAY);
        for (UUID customer : List.of(a, b, c)) merchant(customer, "Also", Merchant.Lifecycle.APPROVED, LAST_MONTH, 2, 2, TODAY);

        assertThat(names(MerchantCatalogSort.CUSTOMERS)).containsExactly("Wide", "Also", "Busy", "Messy");
        assertThat(names(MerchantCatalogSort.PURCHASES)).containsExactly("Busy", "Also", "Messy", "Wide");
        assertThat(names(MerchantCatalogSort.TO_SORT)).containsExactly("Also", "Messy", "Busy", "Wide");
        assertThat(names(MerchantCatalogSort.LAST_SEEN)).containsExactly("Also", "Messy", "Busy", "Wide");
        assertThat(names(MerchantCatalogSort.NAME)).containsExactly("Also", "Busy", "Messy", "Wide");
    }

    private List<String> names(MerchantCatalogSort sort) {
        return service.catalog(MerchantCatalogFilter.IN_USE, sort, null, 0, 25).rows().content().stream()
                .map(MerchantCatalogRowDto::name).toList();
    }

    @Test
    void pagesSliceTheFilteredListAndAPagePastTheEndIsEmpty() {
        for (int i = 0; i < 26; i++) {
            String name = String.format("Shop %02d", i);
            for (UUID customer : List.of(a, b, c)) bought(customer, name, 1, 0);
        }

        MerchantCatalogDto first = service.catalog(MerchantCatalogFilter.IN_USE, MerchantCatalogSort.NAME, null, 0, 25);
        MerchantCatalogDto second = service.catalog(MerchantCatalogFilter.IN_USE, MerchantCatalogSort.NAME, null, 1, 25);
        MerchantCatalogDto past = service.catalog(MerchantCatalogFilter.IN_USE, MerchantCatalogSort.NAME, null, 5, 25);
        MerchantCatalogDto searched = service.catalog(MerchantCatalogFilter.IN_USE, MerchantCatalogSort.NAME, "  SHOP 2", 0, 25);

        assertThat(first.rows().content()).hasSize(25);
        assertThat(first.rows().totalElements()).isEqualTo(26);
        assertThat(first.rows().totalPages()).isEqualTo(2);
        assertThat(second.rows().content()).extracting(MerchantCatalogRowDto::name).containsExactly("Shop 25");
        assertThat(past.rows().content()).isEmpty();
        assertThat(searched.rows().content()).extracting(MerchantCatalogRowDto::name)
                .containsExactly("Shop 20", "Shop 21", "Shop 22", "Shop 23", "Shop 24", "Shop 25");
    }

    @Test
    void aBadPageOrSizeIsRefused() {
        assertThatThrownBy(() -> service.catalog(MerchantCatalogFilter.IN_USE, MerchantCatalogSort.NAME, null, -1, 25))
                .isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> service.catalog(MerchantCatalogFilter.IN_USE, MerchantCatalogSort.NAME, null, 0, 0))
                .isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> service.catalog(MerchantCatalogFilter.IN_USE, MerchantCatalogSort.NAME, null, 0, 101))
                .isInstanceOf(ApiException.class);
        assertThat(service.catalog(MerchantCatalogFilter.IN_USE, MerchantCatalogSort.NAME, null, 0, 100).rows().size()).isEqualTo(100);
    }

    @Test
    void noMerchantsAtAllIsEmptyNotAnError() {
        MerchantCatalogDto dto = inUse();

        assertThat(dto.rows().content()).isEmpty();
        assertThat(dto.rows().totalPages()).isZero();
        assertThat(dto.summary().namesInUse()).isZero();
        assertThat(dto.hiddenNames()).isZero();
    }
}
