package com.finora.ai;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.integrations.anthropic.LlmClient;
import com.finora.integrations.anthropic.LlmClient.LlmCompletion;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.service.SubscriptionService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * A Free question Ask Fyn could not answer does not use up the day's three, over HTTP and a real
 * database, with only the model client replaced. The settings match {@link AiOutboundPayloadIT}'s, so
 * the two share one application context.
 */
@TestPropertySource(properties = {"app.fyn.anthropic-api-key=test-key-not-real", "app.fyn.insights-audience=all"})
class FynUnansweredQuestionIT extends AbstractIntegrationTest {

    @MockitoBean private LlmClient llmClient;
    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;

    private final AtomicBoolean aiIsDown = new AtomicBoolean();
    private final AtomicInteger aiCalls = new AtomicInteger();
    private User user;

    @BeforeEach
    void setUp() {
        when(llmClient.complete(any())).thenAnswer(inv -> {
            aiCalls.incrementAndGet();
            if (aiIsDown.get()) throw new IllegalStateException("model is down");
            return new LlmCompletion("Here is what I found.", List.of(), "claude-haiku-4-5-20251001", 100, 20, "end_turn");
        });
        user = new User();
        user.setEmail("fyn-unanswered-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Fyn Unanswered Test");
        user.setAccountScope(User.SCOPE_USER);
        user.setPhoneVerified(true);
        user.recordAiProcessingConsent(true, Instant.now());
        user = userRepository.save(user);
        subscriptionService.provisionFreeSubscription(user.getId());
    }

    @Test
    void failedQuestionsLeaveAllThreeFreeOnes() {
        aiIsDown.set(true);
        for (int i = 0; i < 3; i++) assertThat(ask().getStatusCode().value()).isEqualTo(502);

        aiIsDown.set(false);
        for (int i = 0; i < 3; i++) {
            ResponseEntity<String> answered = ask();
            assertThat(answered.getStatusCode().value()).as(answered.getBody()).isEqualTo(200);
        }

        ResponseEntity<String> fourth = ask();
        assertThat(fourth.getStatusCode().value()).isEqualTo(403);
        assertThat(fourth.getBody()).contains("ENTITLEMENT_005");
    }

    @Test
    void afterTenFailuresFynAsksThePersonToComeBackLater_withoutCallingTheAi() {
        aiIsDown.set(true);
        for (int i = 0; i < 10; i++) assertThat(ask().getStatusCode().value()).isEqualTo(502);

        int callsSoFar = aiCalls.get();
        ResponseEntity<String> eleventh = ask();

        assertThat(eleventh.getStatusCode().value()).isEqualTo(429);
        assertThat(eleventh.getBody()).contains("FYN_001").contains("Please try again tomorrow.");
        assertThat(aiCalls.get()).isEqualTo(callsSoFar);
    }

    private ResponseEntity<String> ask() {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return restTemplate.exchange("/api/v1/fyn/chat", HttpMethod.POST,
                new HttpEntity<>(Map.of("message", "What did I spend?"), headers), String.class);
    }
}
