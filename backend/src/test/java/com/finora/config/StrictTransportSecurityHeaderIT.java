package com.finora.config;

import com.finora.AbstractIntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.web.server.LocalServerPort;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Pins the Strict-Transport-Security header the API sends (FYN-14), over the real Tomcat
 * connector -- the same way Railway reaches the app: plain HTTP, with the original scheme only in
 * {@code X-Forwarded-Proto}.
 *
 * <p>MockMvc is deliberately not used. {@code MockMvc...secure(true)} fakes a TLS connector, and a
 * test written that way passed while the deployed API sent no HSTS at all: Spring's default only
 * writes the header when {@code request.isSecure()}, which is never true behind Railway. Measured
 * over this connector before the fix: no HSTS with or without {@code X-Forwarded-Proto: https}.
 *
 * <p>Two years (63072000 s), {@code includeSubDomains} kept as it was, and no {@code preload}:
 * adding {@code preload}, or submitting the domain to the browser preload list, is the owner's
 * decision and is hard to undo.
 *
 * <p>Cloudflare's zone-level HSTS setting, when it is on, replaces this header at the edge, so the
 * live value can differ from what this test pins.
 */
class StrictTransportSecurityHeaderIT extends AbstractIntegrationTest {

    private static final String EXPECTED = "max-age=63072000 ; includeSubDomains";

    @LocalServerPort private int port;

    private final HttpClient client = HttpClient.newHttpClient();

    private List<String> hstsFor(String forwardedProto) throws Exception {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/health")).GET();
        if (forwardedProto != null) {
            request.header("X-Forwarded-Proto", forwardedProto);
        }
        HttpResponse<Void> response = client.send(request.build(), HttpResponse.BodyHandlers.discarding());
        assertThat(response.statusCode()).isEqualTo(200);
        // CSP comes from the same headers() block; if it is missing the header writers did not run
        // at all, and an "absent HSTS" assertion below would pass for the wrong reason.
        assertThat(response.headers().firstValue("Content-Security-Policy")).isPresent();
        return response.headers().allValues("Strict-Transport-Security");
    }

    @Test
    void requestForwardedFromHttpsGetsExactlyOneTwoYearHstsHeader() throws Exception {
        assertThat(hstsFor("https")).containsExactly(EXPECTED);
    }

    @Test
    void forwardedProtoIsMatchedCaseInsensitivelyAndOnItsFirstHop() throws Exception {
        assertThat(hstsFor("HTTPS")).containsExactly(EXPECTED);
        assertThat(hstsFor("https, http")).containsExactly(EXPECTED);
    }

    @Test
    void plainHttpGetsNoHsts() throws Exception {
        assertThat(hstsFor(null)).isEmpty();
        assertThat(hstsFor("http")).isEmpty();
        assertThat(hstsFor("http, https")).isEmpty();
    }
}
