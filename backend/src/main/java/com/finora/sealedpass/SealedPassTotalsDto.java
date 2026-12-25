package com.finora.sealedpass;

import java.time.LocalDate;

/**
 * GET /api/v1/admin/referrals/sealed-passes: how the sealed pass is doing, as counts only. No person,
 * code or question is in it, so nobody can be placed beside the question they were asked.
 *
 * @param made                 links made. A sender's unclaimed links are deleted with their account
 * @param opened               links whose envelope was opened at least once
 * @param notReady             links where "I don't have it yet" was tapped
 * @param claimed              people who joined with a pass
 * @param claimedAWeekAgo      of those, the ones whose first 7 days are over
 * @param savedWithinAWeek     of {@code claimedAWeekAgo}, how many saved a first statement in those 7 days
 * @param saved                everyone whose pass was used, however long it took
 * @param savedAMonthAgo       of {@code saved}, the ones whose next 30 days are over
 * @param savedAgain           of {@code savedAMonthAgo}, how many saved another file in those 30 days
 * @param bought               people who joined with a pass and later bought Plus
 * @param othersJoined         other customers who signed up in the same weeks, their first 7 days over
 * @param othersSavedWithinAWeek of {@code othersJoined}, how many saved a first statement in those 7 days
 * @param firstSaved           of the first 20 people to join, how many saved a statement
 * @param reviewBy             60 days after the first link was made; null before that
 */
public record SealedPassTotalsDto(
        boolean enabled, int made, int opened, int notReady, int claimed, int claimedAWeekAgo, int savedWithinAWeek,
        int saved, int savedAMonthAgo, int savedAgain, int bought, int othersJoined, int othersSavedWithinAWeek,
        int firstSaved, LocalDate reviewBy
) {}
