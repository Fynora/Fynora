package com.finora.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.ReferralGrant;
import com.finora.entity.User;
import com.finora.integrations.razorpay.RazorpaySubscriptionGateway;
import com.finora.repository.PlanRepository;
import com.finora.repository.ReferralGrantRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.SubscriptionRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.service.EmailProvider;
import com.finora.service.EmailResult;
import com.finora.service.ProviderType;
import com.finora.service.ReferralGrantSweepService;
import com.finora.service.SubscriptionService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.time.Instant;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Admin "Gift Plus" end to end against the real database: the gift is Plus everywhere the app
 *  reads the plan, ends on its own, and its email goes out once. */
class AdminPlusGiftIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private SubscriptionRepository subscriptionRepository;
    @Autowired private PlanRepository planRepository;
    @Autowired private ReferralGrantRepository grantRepository;
    @Autowired private ReferralGrantSweepService sweepService;
    @Autowired private JdbcTemplate jdbc;
    @MockitoBean private RazorpaySubscriptionGateway gateway;
    @MockitoBean private EmailProvider emailProvider;
    private final ObjectMapper mapper = new ObjectMapper();

    private User createUser(String role) {
        User user = new User();
        user.setEmail("plus-gift-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Mr Gift Tester"); // the email greets "Gift", not "Mr"
        user.setRole(role);
        user.setAccountScope("USER".equals(role) ? User.SCOPE_USER : User.SCOPE_ADMIN);
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    private User customer() {
        User target = createUser("USER");
        subscriptionService.provisionFreeSubscription(target.getId());
        return target;
    }

    private HttpHeaders bearerFor(User user) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return headers;
    }

    private ResponseEntity<String> grant(User admin, User target, int months) {
        return restTemplate.exchange("/api/v1/admin/users/" + target.getId() + "/plus-gift", HttpMethod.POST,
                new HttpEntity<>(Map.of("months", months, "reason", "early customer thank-you"), bearerFor(admin)),
                String.class);
    }

    private ResponseEntity<String> sendEmail(User admin, User target) {
        return restTemplate.exchange("/api/v1/admin/users/" + target.getId() + "/plus-gift/email", HttpMethod.POST,
                new HttpEntity<>(bearerFor(admin)), String.class);
    }

    private JsonNode get(User user, String path) throws Exception {
        ResponseEntity<String> r = restTemplate.exchange(path, HttpMethod.GET, new HttpEntity<>(bearerFor(user)), String.class);
        assertThat(r.getStatusCode()).as(path).isEqualTo(HttpStatus.OK);
        return mapper.readTree(r.getBody()).get("data");
    }

    @Test
    void plainUser_cannotGiveOrEmailAGift() {
        User user = createUser("USER");
        User target = customer();
        assertThat(grant(user, target, 3).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(sendEmail(user, target).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(grantRepository.findByUserIdOrderByCreatedAtDesc(target.getId())).isEmpty();
    }

    @Test
    void gift_isPlusEverywhere_endsThreeCalendarMonthsLater_andIsAudited() throws Exception {
        User admin = createUser("ADMIN");
        User target = customer();
        Instant before = Instant.now();

        ResponseEntity<String> response = grant(admin, target, 3);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode state = mapper.readTree(response.getBody()).get("data");
        assertThat(state.get("running").asBoolean()).isTrue();
        // While it runs, a second gift is not offered.
        assertThat(state.get("blockedReason").asText()).contains("already has a gift of Plus running");

        ReferralGrant gift = grantRepository.findByUserIdAndStatus(target.getId(), ReferralGrant.STATUS_ACTIVE).orElseThrow();
        assertThat(gift.getSource()).isEqualTo(ReferralGrant.SOURCE_ADMIN_GIFT);
        assertThat(gift.getTier()).isEqualTo(ReferralGrant.TIER_PLUS);
        assertThat(gift.getGrantedBy()).isEqualTo(admin.getId());
        ZoneId india = ZoneId.of("Asia/Kolkata");
        assertThat(gift.getExpiresAt().atZone(india).toLocalDate())
                .isEqualTo(gift.getActivatedAt().atZone(india).toLocalDate().plusMonths(3));
        assertThat(gift.getActivatedAt()).isBetween(before.minusSeconds(1), Instant.now().plusSeconds(1));

        // The customer's own view: entitlements say Plus, Billing names the gift, Referrals does not.
        assertThat(get(target, "/api/v1/entitlements").get("planCode").asText()).isEqualTo("PLUS");
        JsonNode billing = get(target, "/api/v1/billing/subscription");
        assertThat(billing.get("planCode").asText()).isEqualTo("FREE");
        assertThat(billing.get("freeGrant").get("planCode").asText()).isEqualTo("PLUS");
        assertThat(billing.get("freeGrant").get("planName").asText()).isEqualTo("Plus");
        assertThat(billing.get("freeGrant").get("source").asText()).isEqualTo("ADMIN_GIFT");
        assertThat(Instant.parse(billing.get("freeGrant").get("endsAt").asText()).truncatedTo(ChronoUnit.SECONDS))
                .isEqualTo(gift.getExpiresAt().truncatedTo(ChronoUnit.SECONDS));
        assertThat(get(target, "/api/v1/referrals/mine").get("grants")).isEmpty();

        // The admin's view: the users list shows Plus.
        JsonNode list = get(admin, "/api/v1/admin/users?q=" + target.getEmail());
        boolean seen = false;
        for (JsonNode row : list.get("content")) {
            if (row.get("id").asText().equals(target.getId().toString())) {
                assertThat(row.get("planCode").asText()).isEqualTo("PLUS");
                seen = true;
            }
        }
        assertThat(seen).isTrue();

        // And the Subscriptions list agrees with it: own plan Free, the gift of Plus beside it.
        // Newest first, so this just-created customer is on the first page.
        boolean onSubscriptions = false;
        for (JsonNode row : get(admin, "/api/v1/admin/subscriptions?size=100").get("content")) {
            if (row.get("userId").asText().equals(target.getId().toString())) {
                assertThat(row.get("planCode").asText()).isEqualTo("FREE");
                assertThat(row.get("freeGrant").get("planCode").asText()).isEqualTo("PLUS");
                assertThat(row.get("freeGrant").get("source").asText()).isEqualTo("ADMIN_GIFT");
                onSubscriptions = true;
            }
        }
        assertThat(onSubscriptions).isTrue();

        List<Map<String, Object>> audit = jdbc.queryForList(
                "select action, entity_id, metadata::text as metadata from audit_logs where user_id = ? and action = 'PLUS_GIFT_GRANTED'",
                target.getId());
        assertThat(audit).hasSize(1);
        assertThat(audit.get(0).get("entity_id")).isEqualTo(gift.getId());
        assertThat((String) audit.get(0).get("metadata")).contains(admin.getId().toString()).contains("\"months\": 3");

        // The customer's phone is told, once, with the gift's own length and end date.
        List<Map<String, Object>> pushes = giftPushes(target);
        assertThat(pushes).hasSize(1);
        assertThat(pushes.get(0).get("channel")).isEqualTo("PUSH");
        assertThat(pushes.get(0).get("category")).isEqualTo("FINANCIAL");
        assertThat(pushes.get(0).get("notification_key")).isEqualTo("PLUS_GIFT_GRANTED_" + gift.getId() + ":PUSH");
        assertThat(pushes.get(0).get("title")).isEqualTo("You have Fynora Plus");
        assertThat(pushes.get(0).get("message")).isEqualTo("A gift from Fynora: 3 months of Plus, free until "
                + ReferralGrantSweepService.EXPIRY_DATE_FORMAT.format(gift.getExpiresAt())
                + ". Nothing to pay and nothing to cancel.");
    }

    private List<Map<String, Object>> giftPushes(User target) {
        return jdbc.queryForList("select channel, category, notification_key, title, message from notifications"
                + " where user_id = ? and type = 'PLUS_GIFT_GRANTED'", target.getId());
    }

    @Test
    void oneMonthGift_pushSaysOneMonth() {
        User admin = createUser("ADMIN");
        User target = customer();
        assertThat(grant(admin, target, 1).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat((String) giftPushes(target).get(0).get("message")).startsWith("A gift from Fynora: 1 month of Plus, free until ");
    }

    @Test
    void customerWhoTurnedOffMoneyPushes_getsTheGiftButNoPush() {
        User admin = createUser("ADMIN");
        User target = customer();
        jdbc.update("insert into notification_preferences (id, user_id, category, channel, enabled)"
                + " values (?, ?, 'FINANCIAL', 'PUSH', false)", UUID.randomUUID(), target.getId());

        assertThat(grant(admin, target, 3).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(grantRepository.findByUserIdAndStatus(target.getId(), ReferralGrant.STATUS_ACTIVE)).isPresent();
        assertThat(giftPushes(target)).isEmpty();
    }

    @Test
    void secondGift_whileOneRuns_isRefused() {
        User admin = createUser("ADMIN");
        User target = customer();
        assertThat(grant(admin, target, 3).getStatusCode()).isEqualTo(HttpStatus.OK);
        ResponseEntity<String> again = grant(admin, target, 3);
        assertThat(again.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(again.getBody()).contains("already has a gift of Plus running");
        assertThat(grantRepository.findByUserIdOrderByCreatedAtDesc(target.getId())).hasSize(1);
        // A refused gift tells the customer nothing.
        assertThat(giftPushes(target)).hasSize(1);
    }

    @Test
    void customerAlreadyOnPlus_isRefused() {
        User admin = createUser("ADMIN");
        User target = customer();
        var sub = subscriptionRepository.findActiveOrTrial(target.getId()).orElseThrow();
        sub.setPlanId(planRepository.findByCode("PLUS").orElseThrow().getId());
        subscriptionRepository.save(sub);

        ResponseEntity<String> response = grant(admin, target, 3);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(response.getBody()).contains("already has Plus");
    }

    @Test
    void pausedPlusSubscription_isRefused() {
        User admin = createUser("ADMIN");
        User target = customer();
        var sub = subscriptionRepository.findActiveOrTrial(target.getId()).orElseThrow();
        sub.setPlanId(planRepository.findByCode("PLUS").orElseThrow().getId());
        sub.setStatus(com.finora.entity.Subscription.STATUS_PAUSED);
        subscriptionRepository.save(sub);

        ResponseEntity<String> response = grant(admin, target, 3);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(response.getBody()).contains("Plus subscription is paused");
        assertThat(grantRepository.findByUserIdOrderByCreatedAtDesc(target.getId())).isEmpty();
    }

    @Test
    void adminAccount_cannotBeGifted() {
        User admin = createUser("ADMIN");
        User colleague = createUser("ADMIN");

        ResponseEntity<String> response = grant(admin, colleague, 3);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(response.getBody()).contains("only be gifted to a customer account");
        assertThat(grantRepository.findByUserIdOrderByCreatedAtDesc(colleague.getId())).isEmpty();
    }

    @Test
    void monthsOutsideOneToTwelve_isABadRequest() {
        User admin = createUser("ADMIN");
        User target = customer();
        assertThat(grant(admin, target, 0).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(grant(admin, target, 13).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(grant(admin, target, 12).getStatusCode()).isEqualTo(HttpStatus.OK);
    }

    @Test
    void gift_endsOnItsOwn_backToFree() throws Exception {
        User admin = createUser("ADMIN");
        User target = customer();
        assertThat(grant(admin, target, 3).getStatusCode()).isEqualTo(HttpStatus.OK);
        ReferralGrant gift = grantRepository.findByUserIdAndStatus(target.getId(), ReferralGrant.STATUS_ACTIVE).orElseThrow();

        // Its end date passes: the plan is Free at once, before the sweep has run.
        jdbc.update("update referral_grants set expires_at = now() - interval '1 minute' where id = ?", gift.getId());
        assertThat(get(target, "/api/v1/entitlements").get("planCode").asText()).isEqualTo("FREE");
        assertThat(get(target, "/api/v1/billing/subscription").get("freeGrant").isNull()).isTrue();

        // The sweep then records it as EXPIRED.
        sweepService.sweep();
        assertThat(grantRepository.findById(gift.getId()).orElseThrow().getStatus()).isEqualTo(ReferralGrant.STATUS_EXPIRED);

        // And a new gift can be given, as the old one is over.
        JsonNode state = get(admin, "/api/v1/admin/users/" + target.getId() + "/plus-gift");
        assertThat(state.get("running").asBoolean()).isFalse();
        assertThat(state.get("blockedReason").isNull()).isTrue();
    }

    @Test
    void expiredButUnsweptGift_doesNotBlockANewOne() {
        User admin = createUser("ADMIN");
        User target = customer();
        assertThat(grant(admin, target, 1).getStatusCode()).isEqualTo(HttpStatus.OK);
        ReferralGrant old = grantRepository.findByUserIdAndStatus(target.getId(), ReferralGrant.STATUS_ACTIVE).orElseThrow();
        jdbc.update("update referral_grants set expires_at = now() - interval '1 minute' where id = ?", old.getId());

        assertThat(grant(admin, target, 3).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(grantRepository.findById(old.getId()).orElseThrow().getStatus()).isEqualTo(ReferralGrant.STATUS_EXPIRED);
        // Each gift is told on its own: the new one gets its own push, not swallowed as a duplicate.
        ReferralGrant current = grantRepository.findByUserIdAndStatus(target.getId(), ReferralGrant.STATUS_ACTIVE).orElseThrow();
        assertThat(giftPushes(target)).extracting(row -> row.get("notification_key")).containsExactlyInAnyOrder(
                "PLUS_GIFT_GRANTED_" + old.getId() + ":PUSH", "PLUS_GIFT_GRANTED_" + current.getId() + ":PUSH");
    }

    @Test
    void email_goesOutOnce_andIsAudited() throws Exception {
        User admin = createUser("ADMIN");
        User target = customer();
        when(emailProvider.sendPlusGiftEmail(anyString(), any(), anyInt(), any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "msg_1"));

        // No gift yet: nothing to email about.
        assertThat(sendEmail(admin, target).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);

        assertThat(grant(admin, target, 3).getStatusCode()).isEqualTo(HttpStatus.OK);
        ResponseEntity<String> sent = sendEmail(admin, target);
        assertThat(sent.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(mapper.readTree(sent.getBody()).get("data").get("emailSentAt").isNull()).isFalse();
        ReferralGrant gift = grantRepository.findByUserIdAndStatus(target.getId(), ReferralGrant.STATUS_ACTIVE).orElseThrow();
        verify(emailProvider, times(1)).sendPlusGiftEmail(eq(target.getEmail()), eq("Gift"), eq(3), eq(gift.getExpiresAt()));

        ResponseEntity<String> again = sendEmail(admin, target);
        assertThat(again.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(again.getBody()).contains("already been sent");
        verify(emailProvider, times(1)).sendPlusGiftEmail(anyString(), any(), anyInt(), any());

        assertThat(jdbc.queryForObject(
                "select count(*) from audit_logs where user_id = ? and action = 'PLUS_GIFT_EMAIL_SENT'",
                Integer.class, target.getId())).isEqualTo(1);
    }

    @Test
    void failedEmail_recordsNothing_andCanBeRetried() throws Exception {
        User admin = createUser("ADMIN");
        User target = customer();
        assertThat(grant(admin, target, 3).getStatusCode()).isEqualTo(HttpStatus.OK);
        when(emailProvider.sendPlusGiftEmail(anyString(), any(), anyInt(), any()))
                .thenReturn(EmailResult.failure(ProviderType.RESEND, "rate limited"))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "msg_2"));

        ResponseEntity<String> failed = sendEmail(admin, target);
        assertThat(failed.getStatusCode()).isEqualTo(HttpStatus.BAD_GATEWAY);
        ReferralGrant gift = grantRepository.findByUserIdAndStatus(target.getId(), ReferralGrant.STATUS_ACTIVE).orElseThrow();
        assertThat(gift.getGiftEmailSentAt()).isNull();
        assertThat(jdbc.queryForObject(
                "select count(*) from audit_logs where user_id = ? and action = 'PLUS_GIFT_EMAIL_SENT'",
                Integer.class, target.getId())).isZero();

        assertThat(sendEmail(admin, target).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(grantRepository.findById(gift.getId()).orElseThrow().getGiftEmailSentAt()).isNotNull();
    }

    private ResponseEntity<String> seen(User user, Object giftId, String body) {
        return restTemplate.exchange("/api/v1/billing/gift/" + giftId + "/seen", HttpMethod.POST,
                new HttpEntity<>(body, bearerFor(user)), String.class);
    }

    private JsonNode letter(User user) throws Exception {
        return get(user, "/api/v1/billing/subscription").get("giftLetter");
    }

    @Test
    void giftLetter_isSeenOncePerApp_andANewGiftHasItsOwn() throws Exception {
        User admin = createUser("ADMIN");
        User target = customer();
        assertThat(letter(target).isNull()).isTrue();

        assertThat(grant(admin, target, 3).getStatusCode()).isEqualTo(HttpStatus.OK);
        ReferralGrant gift = grantRepository.findByUserIdAndStatus(target.getId(), ReferralGrant.STATUS_ACTIVE).orElseThrow();
        JsonNode fresh = letter(target);
        assertThat(fresh.get("giftId").asText()).isEqualTo(gift.getId().toString());
        assertThat(fresh.get("months").asInt()).isEqualTo(3);
        assertThat(fresh.get("seenOnWeb").asBoolean()).isFalse();
        assertThat(fresh.get("seenOnPhone").asBoolean()).isFalse();

        // Seen on the web: the phone still has its turn.
        assertThat(seen(target, gift.getId(), "{\"surface\":\"WEB\"}").getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(letter(target).get("seenOnWeb").asBoolean()).isTrue();
        assertThat(letter(target).get("seenOnPhone").asBoolean()).isFalse();

        // A second tab reporting it again is fine and keeps the first time.
        Instant first = grantRepository.findById(gift.getId()).orElseThrow().getGiftSeenWebAt();
        assertThat(seen(target, gift.getId(), "{\"surface\":\"WEB\"}").getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(grantRepository.findById(gift.getId()).orElseThrow().getGiftSeenWebAt()).isEqualTo(first);

        assertThat(seen(target, gift.getId(), "{\"surface\":\"PHONE\"}").getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(letter(target).get("seenOnPhone").asBoolean()).isTrue();

        // It ends, and a later gift opens its own letter.
        jdbc.update("update referral_grants set expires_at = now() - interval '1 minute' where id = ?", gift.getId());
        assertThat(letter(target).isNull()).isTrue();
        assertThat(grant(admin, target, 12).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(letter(target).get("months").asInt()).isEqualTo(12);
        assertThat(letter(target).get("seenOnWeb").asBoolean()).isFalse();
        assertThat(letter(target).get("seenOnPhone").asBoolean()).isFalse();
    }

    @Test
    void giftLetter_someoneElsesGiftOrABadRequest_changesNothing() {
        User admin = createUser("ADMIN");
        User target = customer();
        User stranger = customer();
        assertThat(grant(admin, target, 3).getStatusCode()).isEqualTo(HttpStatus.OK);
        ReferralGrant gift = grantRepository.findByUserIdAndStatus(target.getId(), ReferralGrant.STATUS_ACTIVE).orElseThrow();

        assertThat(seen(stranger, gift.getId(), "{\"surface\":\"WEB\"}").getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(seen(target, UUID.randomUUID(), "{\"surface\":\"WEB\"}").getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(seen(target, gift.getId(), "{}").getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(seen(target, gift.getId(), "{\"surface\":\"TV\"}").getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(grantRepository.findById(gift.getId()).orElseThrow().getGiftSeenWebAt()).isNull();
    }

    @Test
    void giftLetter_isNotOfferedForAReferralReward_orAGiftOfAnOddLength() throws Exception {
        User admin = createUser("ADMIN");
        User target = customer();
        assertThat(grant(admin, target, 3).getStatusCode()).isEqualTo(HttpStatus.OK);
        ReferralGrant gift = grantRepository.findByUserIdAndStatus(target.getId(), ReferralGrant.STATUS_ACTIVE).orElseThrow();

        // Its end moved by hand: still free Plus, but no letter, and the page still loads.
        jdbc.update("update referral_grants set expires_at = expires_at + interval '3 days' where id = ?", gift.getId());
        JsonNode billing = get(target, "/api/v1/billing/subscription");
        assertThat(billing.get("freeGrant").get("source").asText()).isEqualTo("ADMIN_GIFT");
        assertThat(billing.get("giftLetter").isNull()).isTrue();

        jdbc.update("update referral_grants set expires_at = expires_at - interval '3 days', source = 'REFERRAL' where id = ?", gift.getId());
        assertThat(letter(target).isNull()).isTrue();
        assertThat(seen(target, gift.getId(), "{\"surface\":\"WEB\"}").getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
    }
}
