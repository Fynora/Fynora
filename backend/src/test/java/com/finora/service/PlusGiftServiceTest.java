package com.finora.service;

import com.finora.entity.ReferralGrant;
import org.junit.jupiter.api.Test;

import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;

/** PlusGiftService's date and name helpers. The full flow runs against the database in AdminPlusGiftIT. */
class PlusGiftServiceTest {

    private static ReferralGrant gift(Instant start, Instant end) {
        ReferralGrant g = new ReferralGrant();
        g.setActivatedAt(start);
        g.setExpiresAt(end);
        return g;
    }

    @Test
    void endOf_isThatManyCalendarMonthsLater_inIndiaTime() {
        // 5 Dec 2026 15:30 India time.
        Instant start = Instant.parse("2026-12-05T10:00:00Z");
        assertThat(PlusGiftService.endOf(start, 3)).isEqualTo(Instant.parse("2027-03-05T10:00:00Z"));
        assertThat(PlusGiftService.endOf(start, 12)).isEqualTo(Instant.parse("2027-12-05T10:00:00Z"));
        // 31 Jan + 1 month: February has no 31st, so its last day.
        assertThat(PlusGiftService.endOf(Instant.parse("2027-01-31T06:00:00Z"), 1))
                .isEqualTo(Instant.parse("2027-02-28T06:00:00Z"));
        // 20:00 UTC on 31 Jan is already 1 Feb in India: one month on is 1 Mar in India.
        assertThat(PlusGiftService.endOf(Instant.parse("2027-01-31T20:00:00Z"), 1))
                .isEqualTo(Instant.parse("2027-02-28T20:00:00Z"));
    }

    @Test
    void monthsOf_readsBackEveryLength_includingAClampedMonthEnd() {
        for (Instant start : new Instant[] {
                Instant.parse("2026-12-05T10:00:00Z"), Instant.parse("2027-01-31T06:00:00Z"),
                Instant.parse("2026-08-31T18:45:00Z")}) {
            for (int months = PlusGiftService.MIN_MONTHS; months <= PlusGiftService.MAX_MONTHS; months++) {
                assertThat(PlusGiftService.monthsOf(gift(start, PlusGiftService.endOf(start, months))))
                        .as("%s + %d", start, months).isEqualTo(months);
            }
        }
    }

    @Test
    void firstName_isTheFirstWord_orNull() {
        assertThat(PlusGiftService.firstName("Asha Rao")).isEqualTo("Asha");
        assertThat(PlusGiftService.firstName("  Asha  ")).isEqualTo("Asha");
        assertThat(PlusGiftService.firstName("Asha")).isEqualTo("Asha");
        assertThat(PlusGiftService.firstName(" ")).isNull();
        assertThat(PlusGiftService.firstName(null)).isNull();
    }
}
