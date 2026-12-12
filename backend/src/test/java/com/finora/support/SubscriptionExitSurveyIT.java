package com.finora.support;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.ClientPlatform;
import com.finora.entity.SubscriptionExitSurvey;
import com.finora.entity.SubscriptionExitSurvey.EndedReason;
import com.finora.entity.SubscriptionExitSurvey.Provider;
import com.finora.entity.SubscriptionExitSurvey.Reason;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.repository.FeatureFlagRepository;
import com.finora.repository.PlanRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.SubscriptionExitSurveyStore;
import com.finora.repository.SubscriptionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.service.FeatureFlagService;
import com.finora.service.SubscriptionService;
import com.finora.support.SubscriptionExitSurveyDto.ExitSurveyCard;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static com.finora.support.SubscriptionExitSurveyTestData.daysAgo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * The life of one survey, over real Postgres: when it shows, what two devices can do to it at once, and what an answer
 * leaves behind. The rules run on a hand-built service so the clock can move; the requests run on the real one.
 */
class SubscriptionExitSurveyIT extends AbstractIntegrationTest {

    private static final String BASE = "/api/v1/subscription-exit-survey";
    private static final String ADMIN = "/api/v1/admin/feedback/subscription-exit";

    @Autowired private SubscriptionExitSurveyStore surveys;
    @Autowired private UserRepository userRepository;
    @Autowired private SubscriptionRepository subscriptionRepository;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private PlanRepository planRepository;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;
    @Autowired private TestRestTemplate rest;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private FeatureFlagRepository flags;
    @Autowired private FeatureFlagService realFlags;
    private final ObjectMapper mapper = new ObjectMapper();

    private SubscriptionExitSurveyTestData data;
    private MutableClock clock;
    private FeatureFlagService flagService;
    private SupportAdminAlertService alerts;
    private SubscriptionExitSurveyService service;

    @BeforeEach
    void setUp() {
        data = new SubscriptionExitSurveyTestData(userRepository, subscriptionRepository, subscriptionService,
                planRepository, jdbc);
        clock = new MutableClock(Instant.now());
        flagService = mock(FeatureFlagService.class);
        when(flagService.isEnabled(SubscriptionExitSurveyService.FLAG)).thenReturn(true);
        ClientIdentity identity = mock(ClientIdentity.class);
        when(identity.platform()).thenReturn(ClientPlatform.MOBILE_IOS);
        when(identity.appVersion()).thenReturn("1.2.5");
        alerts = mock(SupportAdminAlertService.class);
        service = new SubscriptionExitSurveyService(surveys, flagService, identity, alerts, userRepository, clock);
    }

    @AfterEach
    void cleanUp() {
        realSwitch(false);
        data.removeAll();
    }

    private User endedCustomer(int daysAgo) {
        User user = data.customer();
        data.ended(user.getId(), daysAgo(daysAgo));
        surveys.insertIfAbsent(user.getId(), daysAgo(daysAgo), "PLUS", "MONTHLY", Provider.RAZORPAY, EndedReason.UNKNOWN);
        return user;
    }

    private ExitSurveyCard card(User user) {
        return service.current(user.getId()).orElseThrow();
    }

    private Optional<ExitSurveyCard> maybe(User user) {
        return service.current(user.getId());
    }

    private SubscriptionExitSurvey row(UUID id) {
        return surveys.findById(id).orElseThrow();
    }

    // ---- When it shows ----

    @Test
    void theWholeLife_shown_putOff_sevenDays_shownAgain_putOff_gone() {
        User user = endedCustomer(5);
        ExitSurveyCard first = card(user);
        assertThat(first.showing()).isEqualTo(1);
        assertThat(first.planCode()).isEqualTo("PLUS");

        service.shown(user.getId(), first.id(), 1);
        service.dismiss(user.getId(), first.id(), 1);
        assertThat(maybe(user)).isEmpty();

        clock.advance(Duration.ofDays(7).minusSeconds(60));
        assertThat(maybe(user)).isEmpty();
        clock.advance(Duration.ofSeconds(120));
        assertThat(card(user).showing()).isEqualTo(2);

        service.shown(user.getId(), first.id(), 2);
        assertThat(row(first.id()).shownCount()).isEqualTo(2);
        service.dismiss(user.getId(), first.id(), 2);
        assertThat(maybe(user)).isEmpty();
        clock.advance(Duration.ofDays(8));
        assertThat(maybe(user)).isEmpty();
    }

    @Test
    void itStaysUntilNotNow_andRunsOutThirtyDaysAfterTheFirstShowing() {
        User user = endedCustomer(5);
        ExitSurveyCard card = card(user);
        service.shown(user.getId(), card.id(), 1);

        clock.advance(Duration.ofDays(30).minusSeconds(60));
        assertThat(card(user).showing()).isEqualTo(1);
        clock.advance(Duration.ofSeconds(120));
        assertThat(maybe(user)).isEmpty();
    }

    /** A first showing on day 90 still gets its 30 days; a customer who never opened the app by then is not asked. */
    @Test
    void ninetyDaysLimitsTheFirstShowingOnly() {
        User seen = endedCustomer(90);
        User unseen = endedCustomer(90);
        service.shown(seen.getId(), card(seen).id(), 1);

        clock.advance(Duration.ofDays(1));

        assertThat(maybe(seen)).isPresent();
        assertThat(maybe(unseen)).isEmpty();
    }

    @Test
    void readingTheCardCountsNothing() {
        User user = endedCustomer(5);
        UUID id = card(user).id();
        card(user);

        assertThat(row(id).shownCount()).isZero();
        assertThat(row(id).firstShownAt()).isNull();
    }

    @Test
    void switchedOff_nobodyIsAsked_evenMidSurvey() {
        User user = endedCustomer(5);
        service.shown(user.getId(), card(user).id(), 1);
        when(flagService.isEnabled(SubscriptionExitSurveyService.FLAG)).thenReturn(false);

        assertThat(maybe(user)).isEmpty();
    }

    @Test
    void payingAgain_hidesIt_andALaterEndingAsksAgain() {
        User user = endedCustomer(40);
        UUID first = card(user).id();

        data.running(user.getId(), "REVENUECAT", "ACTIVE", daysAgo(-20));
        assertThat(maybe(user)).isEmpty();
        // The new plan's payment failing, or its period passing without news, is still not an ending.
        data.running(user.getId(), "REVENUECAT", "PAST_DUE", daysAgo(1));
        assertThat(maybe(user)).isEmpty();

        data.ended(user.getId(), daysAgo(2));
        assertThat(maybe(user)).isEmpty();
        surveys.insertIfAbsent(user.getId(), daysAgo(2), "PLUS", "MONTHLY", Provider.APP_STORE, EndedReason.UNKNOWN);
        assertThat(card(user).id()).isNotEqualTo(first);
    }

    @Test
    void anAnswerEndsItForThatEndingOnly() {
        User user = endedCustomer(40);
        service.answer(user.getId(), card(user).id(), Reason.TOO_EXPENSIVE, null);
        clock.advance(Duration.ofDays(8));
        assertThat(maybe(user)).isEmpty();

        data.ended(user.getId(), daysAgo(2));
        surveys.insertIfAbsent(user.getId(), daysAgo(2), "PLUS", "MONTHLY", Provider.RAZORPAY, EndedReason.UNKNOWN);
        assertThat(maybe(user)).isPresent();
    }

    // ---- Two devices ----

    @Test
    void theSameCardOnTwoDevices_isOneShowing() {
        User user = endedCustomer(5);
        UUID id = card(user).id();
        service.shown(user.getId(), id, 1);
        service.shown(user.getId(), id, 1);
        assertThat(row(id).shownCount()).isEqualTo(1);

        service.dismiss(user.getId(), id, 1);
        service.dismiss(user.getId(), id, 1);
        assertThat(row(id).dismissedCount()).isEqualTo(1);

        clock.advance(Duration.ofDays(8));
        // The second device still has the old card open and presses "Not now" now.
        service.dismiss(user.getId(), id, 1);
        assertThat(card(user).showing()).isEqualTo(2);
    }

    /** A device with a wrong clock or an old build cannot skip the seven days. */
    @Test
    void theSecondShowingCannotBeTakenEarly() {
        User user = endedCustomer(5);
        UUID id = card(user).id();
        service.shown(user.getId(), id, 2);
        service.dismiss(user.getId(), id, 2);
        assertThat(row(id).shownCount()).isZero();

        service.dismiss(user.getId(), id, 1);
        service.shown(user.getId(), id, 2);
        service.dismiss(user.getId(), id, 2);
        assertThat(row(id).shownCount()).isEqualTo(1);
        assertThat(row(id).dismissedCount()).isEqualTo(1);
    }

    @Test
    void eightDevicesAtOnce_useOneShowing_andSaveOneAnswerWithOneAlert() throws Exception {
        User user = endedCustomer(5);
        UUID id = card(user).id();

        atOnce(8, i -> service.shown(user.getId(), id, 1));
        atOnce(8, i -> service.dismiss(user.getId(), id, 1));
        assertThat(row(id).shownCount()).isEqualTo(1);
        assertThat(row(id).dismissedCount()).isEqualTo(1);

        atOnce(8, i -> service.answer(user.getId(), id, Reason.values()[i], "Note " + i));
        SubscriptionExitSurvey saved = row(id);
        assertThat(saved.comment()).isEqualTo("Note " + saved.reason().ordinal());
        verify(alerts, times(1)).alertExitFeedbackReceived(eq(ClientPlatform.MOBILE_IOS), any());
    }

    private interface Step { void run(int i); }

    private void atOnce(int count, Step step) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(count);
        try {
            CyclicBarrier start = new CyclicBarrier(count);
            List<Callable<Void>> calls = new ArrayList<>();
            for (int i = 0; i < count; i++) {
                int n = i;
                calls.add(() -> {
                    start.await();
                    tx.executeWithoutResult(s -> step.run(n));
                    return null;
                });
            }
            for (Future<Void> f : pool.invokeAll(calls)) f.get();
        } finally {
            pool.shutdown();
        }
    }

    // ---- Answering ----

    @Test
    void theFirstAnswerStands_withWhereItCameFrom() {
        User user = endedCustomer(5);
        UUID id = card(user).id();

        service.answer(user.getId(), id, Reason.MISSING_FEATURE, "  Family sharing  ");
        service.answer(user.getId(), id, Reason.OTHER, "Changed my mind");

        assertThat(row(id)).satisfies(s -> {
            assertThat(s.reason()).isEqualTo(Reason.MISSING_FEATURE);
            assertThat(s.comment()).isEqualTo("Family sharing");
            assertThat(s.answerPlatform()).isEqualTo(ClientPlatform.MOBILE_IOS);
            assertThat(s.answerAppVersion()).isEqualTo("1.2.5");
            assertThat(s.shownCount()).isEqualTo(1);
        });
        verify(alerts, times(1)).alertExitFeedbackReceived(any(), any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "   "})
    void anEmptyCommentIsNoComment(String blank) {
        User user = endedCustomer(5);
        UUID id = card(user).id();
        service.answer(user.getId(), id, Reason.OTHER, blank);
        assertThat(row(id).comment()).isNull();
    }

    /** Postgres cannot store U+0000 or half an emoji, and an answer must not be lost over an invisible character. */
    @Test
    void charactersTheDatabaseCannotStore_doNotLoseTheAnswer() {
        User user = endedCustomer(5);
        UUID id = card(user).id();

        ResponseEntity<String> response = call(user, HttpMethod.POST, BASE + "/" + id + "/answer",
                "{\"reason\":\"OTHER\",\"comment\":\"a\\u0000b\\nc \\ud83d\\ude00 \\ud83d\"}");

        assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(row(id).comment()).isEqualTo("ab\nc \uD83D\uDE00");
    }

    /** The customer has already typed it. */
    @Test
    void anAnswerIsKeptAfterTheSwitchGoesOffAndAfterItRanOut() {
        User user = endedCustomer(5);
        UUID id = card(user).id();
        service.shown(user.getId(), id, 1);
        when(flagService.isEnabled(SubscriptionExitSurveyService.FLAG)).thenReturn(false);
        clock.advance(Duration.ofDays(31));

        service.answer(user.getId(), id, Reason.NOT_USED_ENOUGH, null);
        assertThat(row(id).reason()).isEqualTo(Reason.NOT_USED_ENOUGH);
    }

    @Test
    void anotherCustomersSurvey_isNotFound_andNotTouched() {
        User owner = endedCustomer(5);
        User other = data.customer();
        UUID id = card(owner).id();

        assertThatThrownBy(() -> service.shown(other.getId(), id, 1)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> service.dismiss(other.getId(), id, 1)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> service.answer(other.getId(), id, Reason.OTHER, "x")).isInstanceOf(ApiException.class);
        assertThat(row(id).shownCount()).isZero();
        assertThat(row(id).answeredAt()).isNull();
        verify(alerts, never()).alertExitFeedbackReceived(any(), any());
    }

    // ---- Over HTTP ----

    private void realSwitch(boolean on) {
        UUID flagId = jdbc.queryForObject("SELECT id FROM feature_flags WHERE key = ?", UUID.class,
                SubscriptionExitSurveyService.FLAG);
        if (flags.findById(flagId).orElseThrow().isEnabled() != on) realFlags.setEnabled(null, flagId, on);
    }

    private ResponseEntity<String> call(User user, HttpMethod method, String path, String json) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return rest.exchange(path, method, new HttpEntity<>(json, headers), String.class);
    }

    private JsonNode body(ResponseEntity<String> response) throws Exception {
        assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(response.getBody()).get("data");
    }

    @Test
    void theMigrationLeavesItOff() {
        assertThat(realFlags.isEnabled(SubscriptionExitSurveyService.FLAG)).isFalse();
    }

    @Test
    void theApi_fromCardToAnswer() throws Exception {
        User user = endedCustomer(5);
        assertThat(body(call(user, HttpMethod.GET, BASE, null)).isNull()).isTrue();

        realSwitch(true);
        JsonNode card = body(call(user, HttpMethod.GET, BASE, null));
        assertThat(card.get("showing").asInt()).isEqualTo(1);
        String path = BASE + "/" + card.get("id").asText();
        body(call(user, HttpMethod.POST, path + "/shown", "{\"showing\":1}"));
        body(call(user, HttpMethod.POST, path + "/answer", "{\"reason\":\"SWITCHED_APP\",\"comment\":\"<b>Hi</b>\"}"));

        assertThat(body(call(user, HttpMethod.GET, BASE, null)).isNull()).isTrue();
        assertThat(row(UUID.fromString(card.get("id").asText())).comment()).isEqualTo("<b>Hi</b>");
    }

    @Test
    void theApi_refusesWhatItShould() {
        User user = endedCustomer(5);
        String path = BASE + "/" + card(user).id();

        assertThat(call(user, HttpMethod.POST, path + "/answer", "{\"comment\":\"no reason\"}").getStatusCode().value()).isEqualTo(400);
        assertThat(call(user, HttpMethod.POST, path + "/answer", "{\"reason\":\"NOT_A_REASON\"}").getStatusCode().value()).isEqualTo(400);
        assertThat(call(user, HttpMethod.POST, path + "/shown", "{\"showing\":3}").getStatusCode().value()).isEqualTo(400);
        assertThat(call(user, HttpMethod.POST, path + "/answer",
                "{\"reason\":\"OTHER\",\"comment\":\"" + "x".repeat(1001) + "\"}").getStatusCode().value()).isEqualTo(400);
        assertThat(call(user, HttpMethod.POST, path + "/answer",
                "{\"reason\":\"OTHER\",\"comment\":\"" + "x".repeat(1000) + "\"}").getStatusCode().value()).isEqualTo(200);
        assertThat(call(data.customer(), HttpMethod.POST, path + "/dismiss", "{\"showing\":1}").getStatusCode().value()).isEqualTo(404);
        assertThat(rest.getForEntity(BASE, String.class).getStatusCode().value()).isEqualTo(401);
    }

    // ---- Admin ----

    private User admin() {
        User admin = new User();
        admin.setEmail("exit-survey-admin-it-" + UUID.randomUUID() + "@example.com");
        admin.setPasswordHash("irrelevant");
        admin.setFullName("Exit Survey Admin");
        admin.setRole("ADMIN");
        admin.setAccountScope(User.SCOPE_ADMIN);
        admin.setPhoneVerified(true);
        return userRepository.save(admin);
    }

    /** A date range nothing else in the suite uses, so the totals are this test's own. */
    private User oldEnding(int dayOfMonth, String plan, String cycle, Provider provider, EndedReason ended) {
        User user = data.customer();
        surveys.insertIfAbsent(user.getId(), LocalDate.of(2001, 3, dayOfMonth), plan, cycle, provider, ended);
        return user;
    }

    private UUID only(User user) {
        return surveys.findByUserId(user.getId()).get(0).id();
    }

    @Test
    void theAdminPage_countsFiltersAndListsWithoutNames() throws Exception {
        User admin = admin();
        User a = oldEnding(1, "PLUS", "MONTHLY", Provider.RAZORPAY, EndedReason.PAYMENT_FAILED);
        User b = oldEnding(2, "PLUS", "YEARLY", Provider.GOOGLE_PLAY, EndedReason.RENEWAL_TURNED_OFF);
        User c = oldEnding(3, "PLUS", "MONTHLY", Provider.GOOGLE_PLAY, EndedReason.RENEWAL_TURNED_OFF);
        oldEnding(4, null, null, Provider.APP_STORE, EndedReason.UNKNOWN);
        User internal = oldEnding(5, "PLUS", "MONTHLY", Provider.RAZORPAY, EndedReason.UNKNOWN);
        jdbc.update("UPDATE users SET internal_account = true WHERE id = ?", internal.getId());
        service.answer(a.getId(), only(a), Reason.TOO_EXPENSIVE, "Costs a lot");
        service.answer(b.getId(), only(b), Reason.TOO_EXPENSIVE, null);
        service.shown(c.getId(), only(c), 1);
        String march = "?from=2001-03-01&to=2001-03-31";

        JsonNode all = body(call(admin, HttpMethod.GET, ADMIN + "/summary" + march, null));
        assertThat(all.get("eligible").asInt()).isEqualTo(4);
        assertThat(all.get("seen").asInt()).isEqualTo(3);
        assertThat(all.get("responses").asInt()).isEqualTo(2);
        assertThat(all.get("reasons")).hasSize(1);
        assertThat(all.get("reasons").get(0).get("reason").asText()).isEqualTo("TOO_EXPENSIVE");
        assertThat(all.get("reasons").get(0).get("total").asInt()).isEqualTo(2);
        assertThat(all.get("endedReasons").get(0).get("endedReason").asText()).isEqualTo("RENEWAL_TURNED_OFF");

        assertThat(eligible(admin, march + "&provider=GOOGLE_PLAY")).isEqualTo(2);
        assertThat(eligible(admin, march + "&billingCycle=YEARLY")).isEqualTo(1);
        assertThat(eligible(admin, march + "&planCode=PLUS")).isEqualTo(3);
        assertThat(eligible(admin, march + "&endedReason=PAYMENT_FAILED")).isEqualTo(1);
        assertThat(eligible(admin, "?from=2001-03-02&to=2001-03-03")).isEqualTo(2);

        String list = call(admin, HttpMethod.GET, ADMIN + "/answers" + march + "&reason=TOO_EXPENSIVE&size=1", null).getBody();
        JsonNode page = mapper.readTree(list).get("data");
        assertThat(page.get("totalElements").asInt()).isEqualTo(2);
        assertThat(page.get("content")).hasSize(1);
        assertThat(list).doesNotContain(a.getEmail(), b.getEmail(), a.getId().toString(), b.getId().toString(), a.getFullName());
        assertThat(body(call(admin, HttpMethod.GET, ADMIN + "/answers" + march + "&reason=OTHER", null))
                .get("totalElements").asInt()).isZero();

        JsonNode who = body(call(admin, HttpMethod.GET, ADMIN + "/answers/" + only(a) + "/customer", null));
        assertThat(who.get("email").asText()).isEqualTo(a.getEmail());
    }

    private int eligible(User admin, String query) throws Exception {
        return body(call(admin, HttpMethod.GET, ADMIN + "/summary" + query, null)).get("eligible").asInt();
    }

    @Test
    void customersCannotReadTheAdminPage() {
        User user = endedCustomer(5);
        for (String path : List.of("/summary", "/answers", "/answers/" + card(user).id() + "/customer")) {
            assertThat(call(user, HttpMethod.GET, ADMIN + path, null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        }
    }
}
