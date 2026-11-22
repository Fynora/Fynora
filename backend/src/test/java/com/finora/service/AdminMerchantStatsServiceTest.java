package com.finora.service;

import com.finora.activation.ReportingDay;
import com.finora.dto.AdminDtos.MerchantCatalogDto;
import com.finora.dto.AdminDtos.MerchantCatalogFilter;
import com.finora.dto.AdminDtos.MerchantCatalogRowDto;
import com.finora.dto.AdminDtos.MerchantCatalogSort;
import com.finora.exception.ApiException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** What the service adds around the catalog SQL (run by AdminMerchantStatsControllerIT): checks,
 *  the month start in the reporting zone, paging arguments, the summary, the starter list. */
class AdminMerchantStatsServiceTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 11, 22);
    private static final ZoneId IST = ZoneId.of("Asia/Kolkata");
    private static final int STARTERS = MerchantSeedService.curatedMerchants().size();

    private MerchantCatalogQuery query;
    private AdminMerchantStatsService service;
    private final List<MerchantCatalogQuery.Row> rows = new ArrayList<>();

    @BeforeEach
    void setUp() {
        query = mock(MerchantCatalogQuery.class);
        ReportingDay reportingDay = mock(ReportingDay.class);
        when(reportingDay.today()).thenReturn(TODAY);
        when(reportingDay.zone()).thenReturn(IST);
        when(query.run(any(), any(), any(), any(), any(), anyInt(), anyDouble(), any(), anyInt(), anyLong()))
                .thenAnswer(call -> new MerchantCatalogQuery.Result(
                        new MerchantCatalogQuery.Summary(40, 5, 12, 300, 30, 2), rows, 61));
        service = new AdminMerchantStatsService(query, reportingDay);
    }

    @Test
    void asksForOnePageFromTheMonthStartInTheReportingZone() {
        service.catalog(MerchantCatalogFilter.NEEDS_SORTING, MerchantCatalogSort.TO_SORT, "jio", 2, 25);

        // 1 Nov 00:00 IST is 31 Oct 18:30 UTC.
        verify(query).run(eq(MerchantCatalogFilter.NEEDS_SORTING), eq(MerchantCatalogSort.TO_SORT), eq("jio"), eq(TODAY),
                eq(Instant.parse("2026-10-31T18:30:00Z")), eq(3), eq(20.0), any(), eq(25), eq(50L));
    }

    @Test
    void mapsThePageSummaryAndStarterFlag() {
        rows.add(new MerchantCatalogQuery.Row("swiggy", "Swiggy", 9, 40, 2, TODAY, 2));
        rows.add(new MerchantCatalogQuery.Row("jio recharge", "Jio Recharge", 3, 6, 4, TODAY.minusDays(2), 1));

        MerchantCatalogDto dto = service.catalog(MerchantCatalogFilter.IN_USE, MerchantCatalogSort.CUSTOMERS, null, 0, 25);

        assertThat(dto.rows().content()).containsExactly(
                new MerchantCatalogRowDto("Swiggy", 9, 40, 2, TODAY, 2, true),
                new MerchantCatalogRowDto("Jio Recharge", 3, 6, 4, TODAY.minusDays(2), 1, false));
        assertThat(dto.rows().totalElements()).isEqualTo(61);
        assertThat(dto.rows().totalPages()).isEqualTo(3);
        assertThat(dto.summary().namesInUse()).isEqualTo(40);
        assertThat(dto.summary().newThisMonth()).isEqualTo(5);
        assertThat(dto.summary().merchantsInUse()).isEqualTo(300);
        assertThat(dto.summary().unconfirmedInUse()).isEqualTo(30);
        assertThat(dto.summary().starterUnused()).isEqualTo(STARTERS - 2);
        assertThat(dto.summary().starterTotal()).isEqualTo(STARTERS);
        assertThat(dto.hiddenNames()).isEqualTo(12);
        assertThat(dto.minCustomers()).isEqualTo(3);
    }

    @Test
    void starterFilterListsUnusedStartersUnderTheirStarterSpellingIncludingOnesWithNoRows() {
        rows.add(new MerchantCatalogQuery.Row("swiggy", "SWIGGY", 4, 9, 0, TODAY, 2));     // bought from: left out
        rows.add(new MerchantCatalogQuery.Row("zomato", "zomato", 0, 0, 0, null, 2));      // no purchases: listed

        MerchantCatalogDto dto = service.catalog(MerchantCatalogFilter.STARTER_UNUSED, MerchantCatalogSort.CUSTOMERS, null, 0, 100);

        List<String> names = dto.rows().content().stream().map(MerchantCatalogRowDto::name).toList();
        assertThat(names).hasSize(STARTERS - 1).doesNotContain("Swiggy", "SWIGGY").contains("Zomato", "Netmeds");
        assertThat(names).isSortedAccordingTo(String.CASE_INSENSITIVE_ORDER);
        assertThat(dto.rows().content()).filteredOn(r -> r.name().equals("Zomato")).singleElement()
                .isEqualTo(new MerchantCatalogRowDto("Zomato", 0, 0, 0, null, 2, true));
        assertThat(dto.rows().content()).filteredOn(r -> r.name().equals("Netmeds")).singleElement()
                .extracting(MerchantCatalogRowDto::spellings).isEqualTo(1);
        verify(query).run(eq(MerchantCatalogFilter.STARTER_UNUSED), any(), any(), any(), any(), anyInt(), anyDouble(),
                any(), eq(STARTERS), eq(0L));
    }

    @Test
    void starterFilterSearchesAndPagesItsOwnList() {
        MerchantCatalogDto searched = service.catalog(MerchantCatalogFilter.STARTER_UNUSED, MerchantCatalogSort.NAME, " ZOM ", 0, 25);
        MerchantCatalogDto second = service.catalog(MerchantCatalogFilter.STARTER_UNUSED, MerchantCatalogSort.NAME, null, 1, 25);

        assertThat(searched.rows().content()).extracting(MerchantCatalogRowDto::name).containsExactly("Zomato");
        assertThat(second.rows().content()).hasSize(STARTERS - 25);
        assertThat(second.rows().totalPages()).isEqualTo(2);
    }

    @Test
    void aBadPageOrSizeIsRefusedBeforeAnyQuery() {
        assertThatThrownBy(() -> service.catalog(MerchantCatalogFilter.IN_USE, MerchantCatalogSort.NAME, null, -1, 25))
                .isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> service.catalog(MerchantCatalogFilter.IN_USE, MerchantCatalogSort.NAME, null, 0, 0))
                .isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> service.catalog(MerchantCatalogFilter.IN_USE, MerchantCatalogSort.NAME, null, 0, 101))
                .isInstanceOf(ApiException.class);
        verify(query, never()).run(any(), any(), any(), any(), any(), anyInt(), anyDouble(), any(), anyInt(), anyLong());
    }

    @Test
    void likeEscapeMakesPercentUnderscoreAndBackslashPlainText() {
        assertThat(MerchantCatalogQuery.likeEscape("100%_a\\b")).isEqualTo("100\\%\\_a\\\\b");
    }
}
