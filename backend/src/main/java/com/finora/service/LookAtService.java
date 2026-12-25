package com.finora.service;

import com.finora.dto.ChangedAmountDto;
import com.finora.dto.InsightAcknowledgementDto;
import com.finora.dto.InsightsDto;
import com.finora.dto.LookAtRowDto;
import com.finora.dto.RecurringDto;
import com.finora.entity.Account;
import com.finora.entity.Merchant;
import com.finora.people.PeopleService;
import com.finora.people.PeopleSuggestions;
import com.finora.people.PersonNames;
import com.finora.repository.MerchantRepository;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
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
import java.util.stream.Collectors;

/**
 * Insights' "To look at", built on the server (docs/superpowers/specs/2026-10-22-ai-insights-foundation-design.md
 * §8.2) so AI ranking and "Why?" know exactly which rows the user sees. A straight port of
 * mobile/src/lib/insightsFeed.ts's buildToLookAt -- same kinds, thresholds, order and "Got it" keys;
 * LookAtServiceTest holds the app's own cases. Mobile 1.0.0 still builds its own list; the two must
 * agree.
 */
@Service
public class LookAtService {

    /** A category counts as running high from this rise over its usual month: InsightsService's own
     *  mover significance threshold. */
    static final double RUNNING_HIGH_MIN_PCT = 15;
    /** ...and by at least this many rupees, so a small category's swing does not fill the list. */
    static final BigDecimal RUNNING_HIGH_MIN_RUPEES = new BigDecimal("500");
    static final int RUNNING_HIGH_MAX_ROWS = 3;
    /** "Why?" compares with the usual month only when it holds at least this many months (§4.3). */
    static final int WHY_MIN_BASELINE_MONTHS = 2;

    /** What an app adds to {@code also} for the new Insights page's list: its order, no running-high rows
     *  (the page's comparison covers them), and the rows kept with "Check later" last. */
    public static final String PAGE_V2 = "PAGE_V2";
    /** The findings an app must ask for by name: an older one has no screen for them. */
    public static final Set<String> FINDINGS = Set.of("EQUAL_PAYMENTS", "BANK_CHARGE", "PRICE_CHANGE");
    private static final List<String> FINDINGS_ORDER = List.of("EQUAL_PAYMENTS", "BANK_CHARGE", "PRICE_CHANGE");

    private final InsightsService insightsService;
    private final RecurringService recurringService;
    private final RecurringAnswerService recurringAnswerService;
    private final PeopleService peopleService;
    private final InsightAcknowledgementService acknowledgementService;
    private final FeatureFlagService featureFlags;
    private final MerchantRepository merchantRepository;
    private final PersonNames personNames;

    public LookAtService(InsightsService insightsService, RecurringService recurringService,
                         RecurringAnswerService recurringAnswerService, PeopleService peopleService,
                         InsightAcknowledgementService acknowledgementService, FeatureFlagService featureFlags,
                         MerchantRepository merchantRepository, PersonNames personNames) {
        this.insightsService = insightsService;
        this.recurringService = recurringService;
        this.recurringAnswerService = recurringAnswerService;
        this.peopleService = peopleService;
        this.acknowledgementService = acknowledgementService;
        this.featureFlags = featureFlags;
        this.merchantRepository = merchantRepository;
        this.personNames = personNames;
    }

    /** The rows for {@code month} ({@code yyyy-MM}, or null for the newest reporting month), in rules order. */
    public List<LookAtRowDto> rows(UUID userId, String month) {
        return rows(userId, insightsService.buildDetailed(userId, month));
    }

    /** The rows for a month whose insights are already built, in rules order. */
    public List<LookAtRowDto> rows(UUID userId, InsightsService.Built built) {
        return rows(userId, built, Set.of());
    }

    /** {@code also}: what the app can show beyond the first list -- people kinds from
     *  {@link PeopleSuggestions#ASKED_FOR}, {@link #FINDINGS} and {@link #PAGE_V2} (an older app has no screen
     *  for them, and one it does not know breaks its Insights page). */
    public List<LookAtRowDto> rows(UUID userId, InsightsService.Built built, Set<String> also) {
        List<LookAtRowDto> rows = rowsWithAll(userId, built, also).shown();
        return also.contains(PAGE_V2) ? savedLast(rows, acknowledgementService.savedKeys(userId)) : rows;
    }

    /** {@code shown}: the rows the user sees. {@code all}: the same rows before "Got it" took any away
     *  -- what AI insights count as facts of the month, so marking a row "Got it" never changes them
     *  (spec §5.4). People rows are already left out by PeopleService when acknowledged, in both. */
    public record Rows(List<LookAtRowDto> shown, List<LookAtRowDto> all) {}

    /** Both lists for a month whose insights are already built: the sources are read once. */
    public Rows rowsWithAll(UUID userId, InsightsService.Built built) {
        return rowsWithAll(userId, built, Set.of());
    }

    private Rows rowsWithAll(UUID userId, InsightsService.Built built, Set<String> also) {
        Set<String> acks = acknowledgementService.list(userId).stream()
                .map(LookAtService::ackEntry).collect(Collectors.toSet());
        List<RecurringDto> recurring = recurringService.detectForUser(userId);
        // The groups just detected, not a second detection run: it would read every row again.
        List<ChangedAmountDto> changed = recurringAnswerService.changedAmounts(userId, recurring);
        List<PeopleSuggestions.Suggestion> people = peopleService.suggestions(userId, also).items();
        return new Rows(build(built.dto(), recurring, changed, acks, people, built.baselineMonths(),
                        findings(userId, built.pipeline(), also), also.contains(PAGE_V2)),
                build(built.dto(), recurring, changed, Set.of(), people, built.baselineMonths()));
    }

    /** The findings {@code also} names, from the rows the month's insights were built from. */
    private List<LookAtRowDto> findings(UUID userId, InsightsService.Pipeline p, Set<String> also) {
        boolean equal = also.contains("EQUAL_PAYMENTS") && featureFlags.isEnabled("INSIGHT_EQUAL_PAYMENTS");
        boolean charges = also.contains("BANK_CHARGE") && featureFlags.isEnabled("INSIGHT_BANK_CHARGES");
        boolean prices = also.contains("PRICE_CHANGE");
        if (p == null || !(equal || charges || prices)) return List.of();
        Map<UUID, Account> accounts = p.accounts().stream().collect(Collectors.toMap(Account::getId, a -> a));
        Map<UUID, String> merchantNames = new HashMap<>();
        for (Merchant m : merchantRepository.findByUserId(userId)) merchantNames.put(m.getId(), m.getCanonicalName());
        InsightFindings.Input in = new InsightFindings.Input(java.time.YearMonth.parse(p.currentMonth()), p.txns(), p.all(),
                p.refunds(), accounts, merchantNames, personNames.namesFor(userId));
        List<LookAtRowDto> out = new ArrayList<>();
        if (equal) out.addAll(InsightFindings.equalPayments(in));
        if (charges) out.addAll(InsightFindings.bankCharges(in));
        if (prices) out.addAll(InsightFindings.priceChanges(in));
        return out;
    }

    /** Rows kept with "Check later" go to the end, marked, each part in its own order. */
    static List<LookAtRowDto> savedLast(List<LookAtRowDto> rows, Set<String> savedKeys) {
        List<LookAtRowDto> out = new ArrayList<>(rows.stream().filter(r -> !savedKeys.contains(r.key())).toList());
        rows.stream().filter(r -> savedKeys.contains(r.key())).map(LookAtRowDto::keptForLater).forEach(out::add);
        return out;
    }

    private static String ackEntry(InsightAcknowledgementDto a) {
        return a.kind() + "|" + a.itemKey();
    }

    /**
     * buildToLookAt, ported: a card statement to upload, questions about money with people, new
     * repeating payments to answer, repeating payments whose amount moved, and categories running
     * high -- in that order, less what was marked "Got it" ({@code acks} holds {@code KIND|itemKey}).
     */
    static List<LookAtRowDto> build(InsightsDto insights, List<RecurringDto> recurring, List<ChangedAmountDto> changed,
                                    Set<String> acks, List<PeopleSuggestions.Suggestion> people,
                                    Map<String, Integer> baselineMonths) {
        return build(insights, recurring, changed, acks, people, baselineMonths, List.of(), false);
    }

    /** The same list with the new page's findings after the card statement. A payee with a "regular payment
     *  changed" row, answered or not, gets no price row: that row already says it, and asks a question. */
    static List<LookAtRowDto> build(InsightsDto insights, List<RecurringDto> recurring, List<ChangedAmountDto> changed,
                                    Set<String> acks, List<PeopleSuggestions.Suggestion> people,
                                    Map<String, Integer> baselineMonths, List<LookAtRowDto> findings, boolean newPage) {
        List<LookAtRowDto> rows = new ArrayList<>();

        InsightsDto.UnlinkedCardBills bills = insights == null ? null : insights.unlinkedCardBills();
        if (bills != null) {
            String itemKey = bills.month();
            if (!acks.contains("CARD_STATEMENT_MISSING|" + itemKey)) {
                rows.add(LookAtRowDto.cardStatement(bills, itemKey));
            }
        }

        Set<String> changedPayees = new HashSet<>();
        recurring.stream().filter(r -> r.state() == RecurringDto.QuestionState.AMOUNT_CHANGED)
                .forEach(r -> changedPayees.add(normalizeMerchant(r.merchant())));
        changed.forEach(c -> changedPayees.add(normalizeMerchant(c.merchant())));
        findings.stream()
                .filter(f -> !acks.contains(f.key()))
                .filter(f -> !"PRICE_CHANGE".equals(f.ackKind()) || !changedPayees.contains(normalizeMerchant(f.merchant())))
                .sorted(Comparator.comparingInt(f -> FINDINGS_ORDER.indexOf(f.ackKind())))
                .forEach(rows::add);

        // The server already leaves out what was marked "Got it"; this also hides one the moment it is tapped.
        for (PeopleSuggestions.Suggestion s : people) {
            if (!acks.contains(s.kind() + "|" + s.ackKey())) rows.add(LookAtRowDto.people(s));
        }

        for (RecurringDto r : recurring) {
            if (r.state() == RecurringDto.QuestionState.NEEDS_ANSWER) {
                rows.add(LookAtRowDto.newRecurring(r, normalizeMerchant(r.merchant())));
            }
        }

        // A payee can arrive both as a detected group in AMOUNT_CHANGED state and as a changed-amounts
        // entry (a saved answer whose payee is no longer detected); show it once.
        record Change(String merchant, String category, BigDecimal latestAmount, String latestDate) {}
        List<Change> changes = new ArrayList<>();
        for (RecurringDto r : recurring) {
            if (r.state() == RecurringDto.QuestionState.AMOUNT_CHANGED) {
                changes.add(new Change(r.merchant(),
                        r.answer() != null ? r.answer() : (r.category() != null ? r.category() : ""),
                        r.latestAmount() != null ? r.latestAmount() : r.averageAmount(),
                        r.lastDate().toString()));
            }
        }
        for (ChangedAmountDto c : changed) {
            changes.add(new Change(c.merchant(), c.category(), c.latestAmount(), c.latestDate().toString()));
        }
        Set<String> seen = new HashSet<>();
        for (Change c : changes) {
            String merchantKey = normalizeMerchant(c.merchant());
            if (!seen.add(merchantKey)) continue;
            String itemKey = merchantKey + "|" + c.latestDate();
            if (acks.contains("AMOUNT_CHANGED|" + itemKey)) continue;
            rows.add(LookAtRowDto.amountChanged(c.merchant(), c.category(), c.latestAmount(), c.latestDate(), itemKey));
        }

        String month = insights == null ? null : insights.reportingMonth();
        if (month != null && !newPage) {
            insights.movers().stream()
                    .filter(m -> m.pctChange() != null && m.pctChange() >= RUNNING_HIGH_MIN_PCT
                            && m.current().subtract(m.priorAverage()).compareTo(RUNNING_HIGH_MIN_RUPEES) >= 0)
                    .filter(m -> !acks.contains("CATEGORY_HIGH|" + m.category() + "|" + month))
                    .sorted(Comparator.comparing((InsightsDto.CategoryMover m) -> m.current().subtract(m.priorAverage()))
                            .reversed())
                    .limit(RUNNING_HIGH_MAX_ROWS)
                    .forEach(m -> rows.add(LookAtRowDto.runningHigh(m.category(), m.current(), m.priorAverage(), month,
                            m.category() + "|" + month,
                            baselineMonths.getOrDefault(m.category(), 0) >= WHY_MIN_BASELINE_MONTHS)));
        }
        return rows;
    }

    /**
     * The rows in a stored order: keys still present come first, in stored order; every other row
     * follows in rules order. A key no longer present (marked "Got it" since) is dropped; a row that is
     * new since the order was made is appended (spec §5.4).
     */
    static List<LookAtRowDto> applyOrder(List<LookAtRowDto> rules, List<String> storedOrder) {
        Map<String, LookAtRowDto> byKey = new LinkedHashMap<>();
        for (LookAtRowDto r : rules) byKey.put(r.key(), r);
        List<LookAtRowDto> ordered = new ArrayList<>();
        for (String key : storedOrder) {
            LookAtRowDto r = byKey.remove(key);
            if (r != null) ordered.add(r);
        }
        ordered.addAll(byKey.values());
        return ordered;
    }

    private static String normalizeMerchant(String merchant) {
        return merchant == null ? "" : merchant.trim().toLowerCase(Locale.ROOT);
    }
}
