package com.finora.config;

import com.finora.AbstractIntegrationTest;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeSet;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.web.servlet.mvc.method.RequestMappingInfo;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Adding a "/" to the end of an address must never get an anonymous caller past a sign-in rule.
 *
 * <p>GHSA-qrf8-rpgm-gx6r (trailing-slash authorization bypass in Spring Boot request matchers) is
 * accepted in scripts/check-dependency-advisories.py because this backend does not use the matchers
 * it names and denies by default. This test is the measured half of that reason: it asks every mapped
 * route, over the real filter chain, rather than trusting the reading of {@link SecurityConfig}.
 */
class TrailingSlashAuthorizationIT extends AbstractIntegrationTest {

    /** Open to signed-out callers by a "/**" rule, so a trailing slash there is meant to pass. */
    private static final String PUBLIC_TREE = "/api/v1/auth/";

    @LocalServerPort private int serverPort;

    @Autowired
    @Qualifier("requestMappingHandlerMapping")
    private RequestMappingHandlerMapping handlerMapping;

    private final HttpClient client = HttpClient.newHttpClient();

    @Test
    void aRouteThatRefusesAnonymousCallersRefusesThemWithATrailingSlashToo() throws Exception {
        TreeSet<String> protectedRoutes = new TreeSet<>();
        List<String> bypassed = new ArrayList<>();

        for (RequestMappingInfo mapping : handlerMapping.getHandlerMethods().keySet()) {
            String method = mapping.getMethodsCondition().getMethods().stream()
                    .findFirst().map(Enum::name).orElse("GET");
            for (String pattern : mapping.getPatternValues()) {
                String path = pattern.replaceAll("\\{[^/]+}", "00000000-0000-0000-0000-000000000000");
                if (path.startsWith(PUBLIC_TREE) || status(method, path) != 401) {
                    continue;
                }
                protectedRoutes.add(method + " " + pattern);
                int slashed = status(method, path + "/");
                if (slashed != 401) {
                    bypassed.add(method + " " + pattern + "/ answered " + slashed);
                }
            }
        }

        // Guards against passing because nothing was asked: the API has hundreds of signed-in routes.
        assertThat(protectedRoutes).hasSizeGreaterThan(150);
        assertThat(bypassed).isEmpty();
    }

    @Test
    void theAddressesOpenByExactNameDoNotOpenTheirSlashedForms() throws Exception {
        for (String path : List.of("/health/", "/actuator/health/", "/actuator/prometheus/",
                "/actuator/env/", "/api/v1/setup/status/", "/api/v1/app/icon/",
                "/api/v1/billing/offers/")) {
            assertThat(status("GET", path)).as(path).isEqualTo(401);
        }
    }

    private int status(String method, String path) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + serverPort + path))
                .method(method, HttpRequest.BodyPublishers.noBody())
                .build();
        return client.send(request, HttpResponse.BodyHandlers.discarding()).statusCode();
    }
}
