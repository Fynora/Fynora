package com.finora.service;

import java.time.LocalDate;

/**
 * Whether the statements behind a Fyn answer hold the whole period it is about.
 *
 * @param status         the first thing found missing, in the order {@link FynCoverageReader} looks; {@code note}
 *                       says all of them
 * @param note           what to tell the person, or null when nothing is known either way
 * @param through        the last day covered, for COMPLETE and STOPS_EARLY; null otherwise
 * @param offerStatement whether adding a statement would fill what is missing
 */
public record FynCoverage(CoverageStatus status, String note, LocalDate through, boolean offerStatement) {

    public enum CoverageStatus { COMPLETE, STARTS_LATE, STOPS_EARLY, GAP, MONTHS_MISSING, NO_STATEMENT, NOT_KNOWN }
}
