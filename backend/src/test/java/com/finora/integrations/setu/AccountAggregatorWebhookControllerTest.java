package com.finora.integrations.setu;

import com.finora.service.WebhookEventService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class AccountAggregatorWebhookControllerTest {

    private static final String SECRET = "test-webhook-secret";

    private SetuProperties properties;
    private WebhookEventService webhookEventService;
    private AccountAggregatorWebhookDispatcher dispatcher;
    private AccountAggregatorWebhookController controller;

    @BeforeEach
    void setUp() {
        properties = new SetuProperties();
        properties.setClientId("client-id");
        properties.setClientSecret("client-secret");
        properties.setWebhookSecret(SECRET);

        webhookEventService = mock(WebhookEventService.class);
        dispatcher = mock(AccountAggregatorWebhookDispatcher.class);
        controller = new AccountAggregatorWebhookController(properties, webhookEventService, dispatcher);

        when(webhookEventService.claim(any(), any(), any(), any())).thenReturn(true);
    }

    @Test
    void rejectsASignatureThatIsNotValidHex() {
        String body = "{\"event\":\"consent.revoked\",\"consentHandleId\":\"consent-1\"}";
        ResponseEntity<Void> response = controller.receive("not-the-real-signature", body);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        verifyNoInteractions(dispatcher);
    }

    @Test
    void rejectsWellFormedHexThatIsTheWrongSignature() {
        // Exercises the MessageDigest.isEqual comparison itself (constant-time fix), not just the
        // hex-parsing failure path above -- valid hex, valid length, simply the wrong value.
        String body = "{\"event\":\"consent.revoked\",\"consentHandleId\":\"consent-1\"}";
        String wrongButValidHex = "0".repeat(64);

        ResponseEntity<Void> response = controller.receive(wrongButValidHex, body);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        verifyNoInteractions(dispatcher);
    }

    @Test
    void acceptsAValidSignatureAndDispatches() throws Exception {
        String body = "{\"event\":\"consent.revoked\",\"consentHandleId\":\"consent-1\"}";
        String signature = hmacSha256Hex(body, SECRET);

        ResponseEntity<Void> response = controller.receive(signature, body);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        verify(dispatcher).dispatch("consent.revoked", "consent-1");
        verify(webhookEventService).markProcessed(expectedKey(body));
    }

    @Test
    void theReplayKeyIsTheSha256OfTheExactSignedBody() throws Exception {
        // FYN-22: the key must come only from bytes the HMAC covers. Computed here independently
        // of the controller, so a change to what the key is derived from fails this test.
        String body = "{\"event\":\"consent.revoked\",\"consentHandleId\":\"consent-1\"}";

        controller.receive(hmacSha256Hex(body, SECRET), body);

        verify(webhookEventService).claim(eq(expectedKey(body)), eq("SETU"), eq("consent.revoked"), any());
    }

    @Test
    void theSameSignedBodyDeliveredTwiceIsDispatchedOnce() throws Exception {
        Set<String> claimed = new HashSet<>();
        when(webhookEventService.claim(any(), any(), any(), any()))
                .thenAnswer(invocation -> claimed.add(invocation.getArgument(0)));
        String body = "{\"event\":\"consent.revoked\",\"consentHandleId\":\"consent-1\"}";
        String signature = hmacSha256Hex(body, SECRET);

        ResponseEntity<Void> first = controller.receive(signature, body);
        ResponseEntity<Void> second = controller.receive(signature, body);

        assertThat(first.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(second.getStatusCode()).isEqualTo(HttpStatus.OK);
        verify(dispatcher, times(1)).dispatch("consent.revoked", "consent-1");
    }

    @Test
    void aDifferentSignedBodyIsANewEventAndIsDispatched() throws Exception {
        Set<String> claimed = new HashSet<>();
        when(webhookEventService.claim(any(), any(), any(), any()))
                .thenAnswer(invocation -> claimed.add(invocation.getArgument(0)));
        String first = "{\"event\":\"consent.revoked\",\"consentHandleId\":\"consent-1\",\"timestamp\":\"t1\"}";
        String second = "{\"event\":\"consent.revoked\",\"consentHandleId\":\"consent-1\",\"timestamp\":\"t2\"}";

        controller.receive(hmacSha256Hex(first, SECRET), first);
        controller.receive(hmacSha256Hex(second, SECRET), second);

        verify(dispatcher, times(2)).dispatch("consent.revoked", "consent-1");
        assertThat(claimed).containsExactlyInAnyOrder(expectedKey(first), expectedKey(second));
    }

    @Test
    void anAlreadyClaimedBodyIsNotDispatched() throws Exception {
        String body = "{\"event\":\"consent.revoked\",\"consentHandleId\":\"consent-1\"}";
        String signature = hmacSha256Hex(body, SECRET);
        when(webhookEventService.claim(eq(expectedKey(body)), eq("SETU"), eq("consent.revoked"), any()))
                .thenReturn(false);

        ResponseEntity<Void> response = controller.receive(signature, body);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        verifyNoInteractions(dispatcher);
    }

    private static String expectedKey(String body) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(body.getBytes(StandardCharsets.UTF_8));
        return "setu:" + HexFormat.of().formatHex(digest).substring(0, 40);
    }

    private static String hmacSha256Hex(String body, String secret) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        byte[] out = mac.doFinal(body.getBytes(StandardCharsets.UTF_8));
        return HexFormat.of().formatHex(out);
    }
}
