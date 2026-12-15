package com.finora.support;

import com.finora.dto.PagedResponse;
import com.finora.entity.ClientPlatform;
import com.finora.entity.SubscriptionExitSurvey;
import com.finora.entity.SubscriptionExitSurvey.EndedReason;
import com.finora.entity.SubscriptionExitSurvey.Reason;
import com.finora.exception.ApiException;
import com.finora.repository.SubscriptionExitSurveyStore;
import com.finora.repository.SubscriptionExitSurveyStore.Filter;
import com.finora.repository.SubscriptionExitSurveyStore.Totals;
import com.finora.repository.SubscriptionExitSurveyStore.YearTotal;
import com.finora.repository.UserRepository;
import com.finora.service.BillingCalendar;
import com.finora.service.FeatureFlagService;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveyAnswerRow;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveyCard;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveyCustomer;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveyEndedReasonCount;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveyReasonCount;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveySummary;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveyYearTotals;
import com.finora.util.AfterCommit;
import com.finora.util.PageBounds;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * "Why didn't you continue your paid plan?": which card a customer sees, what they do with it, and what the admin page
 * reads. Spec: docs/superpowers/specs/2026-12-12-subscription-exit-survey-design.md.
 *
 * <p>The switch decides who is <em>asked</em>. An answer to a card already on screen is still saved after the switch is
 * turned off, or after the survey has run out: the customer has typed it, and losing it helps nobody.
 *
 * <p>The comment is the customer's own words. It is never logged, and never put in an alert or an exception message.
 */
@Service
public class SubscriptionExitSurveyService {

    /** Off until Sid turns it on (V375). */
    public static final String FLAG = "SUBSCRIPTION_EXIT_SURVEY";

    /** How long after the paid plan ended a customer can be asked for the first time. */
    static final Duration FIRST_SHOWING_WITHIN = Duration.ofDays(90);
    /** The wait after the first "Not now". */
    static final Duration REMIND_AFTER = Duration.ofDays(7);
    /** How long a survey lasts from its first showing. */
    static final Duration LASTS = Duration.ofDays(30);

    private final SubscriptionExitSurveyStore surveys;
    private final FeatureFlagService featureFlags;
    private final ClientIdentity clientIdentity;
    private final SupportAdminAlertService adminAlerts;
    private final UserRepository userRepository;
    private final Clock clock;

    @Autowired
    public SubscriptionExitSurveyService(SubscriptionExitSurveyStore surveys, FeatureFlagService featureFlags,
                                         ClientIdentity clientIdentity, SupportAdminAlertService adminAlerts,
                                         UserRepository userRepository) {
        this(surveys, featureFlags, clientIdentity, adminAlerts, userRepository, Clock.systemUTC());
    }

    SubscriptionExitSurveyService(SubscriptionExitSurveyStore surveys, FeatureFlagService featureFlags,
                                  ClientIdentity clientIdentity, SupportAdminAlertService adminAlerts,
                                  UserRepository userRepository, Clock clock) {
        this.surveys = surveys;
        this.featureFlags = featureFlags;
        this.clientIdentity = clientIdentity;
        this.adminAlerts = adminAlerts;
        this.userRepository = userRepository;
        this.clock = clock;
    }

    /** The card to show this customer now, or empty. Reading it changes nothing: the app says when it is on screen. */
    @Transactional(readOnly = true)
    public Optional<ExitSurveyCard> current(UUID userId) {
        if (!featureFlags.isEnabled(FLAG)) return Optional.empty();
        Instant now = clock.instant();
        return surveys.findShowable(userId,
                        BillingCalendar.dateOf(now).minusDays(FIRST_SHOWING_WITHIN.toDays()), now.minus(LASTS),
                        now.minus(REMIND_AFTER))
                .map(s -> new ExitSurveyCard(s.id(), s.planCode(), s.dismissedCount() + 1));
    }

    @Transactional
    public void shown(UUID userId, UUID id, int showing) {
        Instant now = clock.instant();
        if (!surveys.markShown(id, userId, showing, now, now.minus(REMIND_AFTER))) requireOwn(userId, id);
    }

    @Transactional
    public void dismiss(UUID userId, UUID id, int showing) {
        Instant now = clock.instant();
        if (!surveys.dismiss(id, userId, showing, now, now.minus(REMIND_AFTER))) requireOwn(userId, id);
    }

    /** Saves the answer once. Sending it again is not an error: the first one stands and no second alert goes out. */
    @Transactional
    public void answer(UUID userId, UUID id, Reason reason, String comment) {
        Instant now = clock.instant();
        String words = storable(comment);
        ClientPlatform platform = clientIdentity.platform();
        if (!surveys.answer(id, userId, reason, words, platform, clientIdentity.appVersion(), now)) {
            requireOwn(userId, id);
            return;
        }
        AfterCommit.run("subscription exit feedback admin alert", () -> adminAlerts.alertExitFeedbackReceived(platform, now));
    }

    /** Trimmed, null when nothing is left. Postgres refuses U+0000 and half of an emoji, and the customer would lose an
     *  answer over a character they cannot see, so those are dropped. */
    private static String storable(String comment) {
        if (comment == null) return null;
        String kept = comment.codePoints().filter(c -> c != 0 && Character.getType(c) != Character.SURROGATE)
                .collect(StringBuilder::new, StringBuilder::appendCodePoint, StringBuilder::append).toString().strip();
        return kept.isEmpty() ? null : kept;
    }

    /** Another customer's survey and one that does not exist look the same from outside. */
    private void requireOwn(UUID userId, UUID id) {
        if (!surveys.existsForUser(id, userId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "This question is no longer available; you don't need to answer it.");
        }
    }

    // ---- Admin page ----

    @Transactional(readOnly = true)
    public ExitSurveySummary summary(Filter filter) {
        Totals totals = surveys.totals(filter);
        return new ExitSurveySummary(totals.eligible(), totals.seen(), totals.answered(),
                surveys.countByReason(filter).stream()
                        .map(c -> new ExitSurveyReasonCount(Reason.valueOf(c.value()), c.total())).toList(),
                surveys.countByEndedReason(filter).stream()
                        .map(c -> new ExitSurveyEndedReasonCount(EndedReason.valueOf(c.value()), c.total())).toList(),
                olderYears());
    }

    private List<ExitSurveyYearTotals> olderYears() {
        Map<Integer, List<YearTotal>> byYear = surveys.yearTotals().stream()
                .collect(Collectors.groupingBy(YearTotal::year, LinkedHashMap::new, Collectors.toList()));
        return byYear.entrySet().stream().map(e -> new ExitSurveyYearTotals(e.getKey(), measure(e.getValue(), "ELIGIBLE"),
                measure(e.getValue(), "SEEN"), measure(e.getValue(), "RESPONSES"),
                e.getValue().stream().filter(t -> !NOT_REASONS.contains(t.measure()))
                        .map(t -> new ExitSurveyReasonCount(Reason.valueOf(t.measure()), t.total())).toList())).toList();
    }

    private static final Set<String> NOT_REASONS = Set.of("ELIGIBLE", "SEEN", "RESPONSES");

    private static long measure(List<YearTotal> year, String name) {
        return year.stream().filter(t -> t.measure().equals(name)).mapToLong(YearTotal::total).sum();
    }

    @Transactional(readOnly = true)
    public PagedResponse<ExitSurveyAnswerRow> answers(Filter filter, Reason reason, int page, int size) {
        int safePage = PageBounds.safePage(page);
        int safeSize = PageBounds.safeSize(size);
        return PagedResponse.of(new PageImpl<>(
                surveys.findAnswers(filter, reason, safePage, safeSize).stream().map(ExitSurveyAnswerRow::from).toList(),
                PageRequest.of(safePage, safeSize), surveys.countAnswers(filter, reason)));
    }

    @Transactional(readOnly = true)
    public ExitSurveyCustomer customer(UUID id) {
        return surveys.findById(id).map(SubscriptionExitSurvey::userId).flatMap(userRepository::findById)
                .map(u -> new ExitSurveyCustomer(u.getId(), u.getFullName(), u.getEmail()))
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Answer not found."));
    }
}
