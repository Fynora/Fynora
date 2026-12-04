package com.finora.imports.analysis;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The two numbers that decide whether a parser capability is worth building.
 *
 * <p>Both already existed as facts of a parse run and were both thrown away when the request ended.
 * That cost something concrete: a capability was designed, implemented, debugged through two
 * failures and then deleted, because measurement showed it never fired once across eleven real
 * statements. The measurement came from a temporary probe printing to a console on one laptop.
 * Nothing about it was repeatable, and nobody but the person running it could see it.
 *
 * <p>Persisting these turns that console output into evidence anyone can query, which is the whole
 * difference between "HSBC is broken" and "the engine cannot anchor rows whose date value falls
 * outside the header column, 97 times in this document".
 *
 * <h2>Why the histogram and not a set</h2>
 * {@code DocumentContext.record} has set semantics, so one occurrence of a reason in a 2500-line
 * document lights the same marker as two thousand. That makes "is this a geometry problem or a
 * format problem" unanswerable, because both reasons appear in every real statement measured —
 * including ones that parse perfectly. Only the proportion says where the fault is.
 *
 * @param rowCount          transactions actually extracted, across every section. Null when the
 *                          document failed before extraction, which is different from zero.
 * @param unanchoredReasons rows that failed to become transaction anchors, by reason. Never the
 *                          rows themselves — this table holds structure and outcome, never
 *                          statement content.
 * @param identity          which bank and statement type the engine read the document as; never
 *                          null ({@link DocumentIdentity#NONE} when nothing was identified).
 * @param tableHeaders      the column headers of the table(s) the reader located, in the order it
 *                          read them (V348). The same names the layout fingerprint is hashed from,
 *                          so they say what the fingerprint stands for -- and, when a read fails,
 *                          which row the reader took for the header. Header names only, never a
 *                          cell value (Sid, 2026-10-22: header names stay unmasked). Empty when no
 *                          table was located. Capped by {@link #MAX_HEADERS} and
 *                          {@link #MAX_HEADER_LENGTH}, because a wrongly picked "header" row is
 *                          whatever text the reader took for one.
 */
public record ParseDiagnostics(Integer rowCount, Map<String, Integer> unanchoredReasons,
                               DocumentIdentity identity, List<String> tableHeaders) {

    /** Nothing measured. Distinct from "measured, and the answer was zero". */
    public static final ParseDiagnostics NONE = new ParseDiagnostics(null, Map.of());

    /** More columns than any statement layout has; past it the rest are dropped. */
    public static final int MAX_HEADERS = 40;
    /** Longer than any real column name; a longer one is cut to this many characters. */
    public static final int MAX_HEADER_LENGTH = 80;

    public ParseDiagnostics {
        unanchoredReasons = byCountDescending(unanchoredReasons);
        if (identity == null) identity = DocumentIdentity.NONE;
        tableHeaders = capped(tableHeaders);
    }

    public ParseDiagnostics(Integer rowCount, Map<String, Integer> unanchoredReasons, DocumentIdentity identity) {
        this(rowCount, unanchoredReasons, identity, List.of());
    }

    public ParseDiagnostics(Integer rowCount, Map<String, Integer> unanchoredReasons) {
        this(rowCount, unanchoredReasons, DocumentIdentity.NONE, List.of());
    }

    public static ParseDiagnostics of(int rowCount, Map<String, Integer> unanchoredReasons) {
        return new ParseDiagnostics(rowCount, unanchoredReasons);
    }

    /** The same measurements, with what the engine identified the document as. */
    public ParseDiagnostics withIdentity(DocumentIdentity documentIdentity) {
        return new ParseDiagnostics(rowCount, unanchoredReasons, documentIdentity, tableHeaders);
    }

    /** The same measurements, with the column headers of the table(s) the reader located. */
    public ParseDiagnostics withTableHeaders(List<String> headers) {
        return new ParseDiagnostics(rowCount, unanchoredReasons, identity, headers);
    }

    /** Blank names dropped, each name trimmed and cut, at most {@link #MAX_HEADERS}; never null. */
    private static List<String> capped(List<String> headers) {
        if (headers == null || headers.isEmpty()) return List.of();
        List<String> kept = new ArrayList<>();
        for (String header : headers) {
            if (kept.size() == MAX_HEADERS) break;
            if (header == null || header.isBlank()) continue;
            String name = header.strip();
            // By code point, so a cut never splits a character in two.
            kept.add(name.codePointCount(0, name.length()) > MAX_HEADER_LENGTH
                    ? name.substring(0, name.offsetByCodePoints(0, MAX_HEADER_LENGTH)) : name);
        }
        return List.copyOf(kept);
    }

    /** Total rows that could not be anchored, however they failed. */
    public int unanchoredRowCount() {
        int total = 0;
        for (int count : unanchoredReasons.values()) total += count;
        return total;
    }

    /**
     * Ordered by count descending, then reason ascending.
     *
     * <p>Deliberately NOT {@code Map.copyOf}, and this is load-bearing rather than stylistic: that
     * returns an immutable map with unspecified iteration order, so it would scramble the histogram
     * on the way to the database and the same parse run could serialise two different ways. The
     * upstream {@code DocumentContext.unanchoredReasons()} already hands back a {@code Map.copyOf},
     * so insertion order is gone before this record ever sees it — sorting here is what makes the
     * stored JSON deterministic at all, and it puts the dominant reason first, which is the one
     * that decides whether a capability is worth building.
     */
    private static Map<String, Integer> byCountDescending(Map<String, Integer> raw) {
        if (raw == null || raw.isEmpty()) return Map.of();
        List<Map.Entry<String, Integer>> entries = new ArrayList<>(raw.entrySet());
        entries.sort(Comparator.<Map.Entry<String, Integer>>comparingInt(Map.Entry::getValue).reversed()
                .thenComparing(Map.Entry::getKey));
        Map<String, Integer> ordered = new LinkedHashMap<>();
        for (Map.Entry<String, Integer> entry : entries) ordered.put(entry.getKey(), entry.getValue());
        return Collections.unmodifiableMap(ordered);
    }
}
