package com.finora.health;

import com.finora.config.ClientIpResolver;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Drives a real ClientIpResolver (not a stub), so these check the alarm end to end: request in,
 * health status out. Addresses are RFC 5737 documentation addresses and RFC 6598 shared space.
 */
class ForwardedHeaderHealthProviderTest {

    private static final String VISITOR = "203.0.113.9";
    private static final String RAILWAY_HOP = "100.64.12.34";

    private static ClientIpResolver resolver(boolean trust) {
        ClientIpResolver resolver = new ClientIpResolver();
        ReflectionTestUtils.setField(resolver, "trustProxyHeaders", trust);
        ReflectionTestUtils.setField(resolver, "trustedProxyHops", 2);
        return resolver;
    }

    private static void send(ClientIpResolver resolver, String forwardedFor) {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/auth/login");
        request.setRemoteAddr("10.0.0.1");
        if (forwardedFor != null) request.addHeader("X-Forwarded-For", forwardedFor);
        resolver.resolve(request);
    }

    @Test
    void off_whenProxyHeadersAreNotTrusted() {
        HealthCheckResult result = new ForwardedHeaderHealthProvider(resolver(false)).check();

        assertThat(result.status()).isEqualTo(HealthStatus.OFF);
    }

    @Test
    void up_beforeAnyProxiedRequest() {
        HealthCheckResult result = new ForwardedHeaderHealthProvider(resolver(true)).check();

        assertThat(result.status()).isEqualTo(HealthStatus.UP);
        assertThat(result.detail()).contains("No request with X-Forwarded-For yet");
    }

    @Test
    void up_whileEveryRequestHasTheExpectedShape_andRequestsWithoutTheHeaderDoNotCount() {
        ClientIpResolver resolver = resolver(true);
        send(resolver, VISITOR + ", " + RAILWAY_HOP);
        send(resolver, VISITOR + ", " + RAILWAY_HOP);
        send(resolver, null);

        HealthCheckResult result = new ForwardedHeaderHealthProvider(resolver).check();

        assertThat(result.status()).isEqualTo(HealthStatus.UP);
        assertThat(result.detail()).contains("2 request(s) with X-Forwarded-For and 1 without");
    }

    @Test
    void degraded_onceOneRequestArrivesWithADifferentShape_andTheDetailHoldsNoAddress() {
        ClientIpResolver resolver = resolver(true);
        send(resolver, VISITOR + ", " + RAILWAY_HOP);
        send(resolver, VISITOR);

        HealthCheckResult result = new ForwardedHeaderHealthProvider(resolver).check();

        assertThat(result.status()).isEqualTo(HealthStatus.DEGRADED);
        assertThat(result.detail())
                .contains("1 request(s) arrived with a different number of X-Forwarded-For entries than the 2 expected")
                .contains("last: 1 entries")
                .contains("docs/engineering/observability.md")
                .doesNotContain(VISITOR).doesNotContain(RAILWAY_HOP);
    }

    @Test
    void nameAndCategory() {
        ForwardedHeaderHealthProvider provider = new ForwardedHeaderHealthProvider(resolver(true));

        assertThat(provider.name()).isEqualTo("Client Address Headers");
        assertThat(provider.category()).isEqualTo("Platform");
    }
}
