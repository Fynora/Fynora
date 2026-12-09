package com.finora.observability;

import com.finora.AbstractIntegrationTest;
import com.finora.service.AuditService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.ResponseEntity;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Proves the security counters reach the Prometheus scrape of the running application, under the
 * exact series names and labels the rules in {@code ops/monitoring/alerts.yml} query.
 *
 * <p>{@link SecurityMetrics} is called through static methods that write to Micrometer's global
 * registry, not to an injected one. That only works if Spring Boot has added the application's
 * registry to the global one, and nothing but a real scrape can show that it has: a unit test with
 * its own registry would pass either way.
 */
class SecurityMetricsExportIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private AuditService auditService;

    private String scrape() {
        ResponseEntity<String> response =
                restTemplate.getForEntity(actuatorUrl("prometheus"), String.class);
        assertThat(response.getStatusCode().is2xxSuccessful())
                .as("the scrape must work; without it these counters are invisible")
                .isTrue();
        return response.getBody();
    }

    /** The value of the one sample of {@code series} whose label set contains {@code label}. */
    private static double sample(String scrape, String series, String label) {
        Matcher m = Pattern.compile("(?m)^" + Pattern.quote(series) + "\\{([^}]*)\\} (\\S+)$").matcher(scrape);
        Double found = null;
        while (m.find()) {
            if (!m.group(1).contains(label)) continue;
            assertThat(found).as("%s with %s must be one series, not several", series, label).isNull();
            found = Double.parseDouble(m.group(2));
        }
        assertThat(found).as("%s with %s must be in the scrape", series, label).isNotNull();
        return found;
    }

    @Test
    void everySeriesTheAlertsQueryIsInTheScrape_evenIfNothingHasHappened() {
        String scrape = scrape();

        for (String action : SecurityMetrics.COUNTED_AUDIT_ACTIONS) {
            sample(scrape, "finora_security_audit_event_total", "action=\"" + action + "\"");
        }
        sample(scrape, "finora_security_rate_limit_refused_total", "scope=\"per_client\"");
        sample(scrape, "finora_security_rate_limit_refused_total", "scope=\"auth_global\"");
        sample(scrape, "finora_security_webhook_signature_rejected_total", "provider=\"razorpay\"");
        sample(scrape, "finora_security_webhook_signature_rejected_total", "provider=\"revenuecat\"");
        sample(scrape, "finora_security_webhook_signature_rejected_total", "provider=\"setu\"");
        sample(scrape, "finora_security_upload_scan_total", "outcome=\"infected\"");
        sample(scrape, "finora_security_upload_scan_total", "outcome=\"unavailable\"");
    }

    @Test
    void anAuditEntryWrittenByTheRealAuditServiceRaisesItsSeriesInTheScrape() {
        double before = sample(scrape(), "finora_security_audit_event_total", "action=\"LOGIN_FAILED\"");

        auditService.record(null, "LOGIN_FAILED", "User", null);

        assertThat(sample(scrape(), "finora_security_audit_event_total", "action=\"LOGIN_FAILED\"") - before)
                .isEqualTo(1.0);
    }

    @Test
    void anAuditEntryWrittenOutsideTheCallersTransactionIsCountedOnce() {
        double before = sample(scrape(), "finora_security_audit_event_total", "action=\"PASSWORD_CHANGED\"");

        auditService.recordEvenOnRollback(null, "PASSWORD_CHANGED", "User", null);

        assertThat(sample(scrape(), "finora_security_audit_event_total", "action=\"PASSWORD_CHANGED\"") - before)
                .as("recordEvenOnRollback delegates to record; the entry must not be counted twice")
                .isEqualTo(1.0);
    }

    @Test
    void anAuditActionThatIsNotListedNeverBecomesASeries() {
        auditService.record(null, "SECURITY_METRICS_IT_UNLISTED_ACTION", "User", null);

        assertThat(scrape()).doesNotContain("SECURITY_METRICS_IT_UNLISTED_ACTION");
    }

    @Test
    void theOtherThreeCountersReachTheScrapeThroughTheStaticMethods() {
        String first = scrape();
        double refused = sample(first, "finora_security_rate_limit_refused_total", "scope=\"auth_global\"");
        double rejected = sample(first, "finora_security_webhook_signature_rejected_total", "provider=\"setu\"");
        double infected = sample(first, "finora_security_upload_scan_total", "outcome=\"infected\"");

        SecurityMetrics.rateLimitRefused(SecurityMetrics.RateLimitScope.AUTH_GLOBAL);
        SecurityMetrics.webhookSignatureRejected(SecurityMetrics.WebhookProvider.SETU);
        SecurityMetrics.uploadScan(SecurityMetrics.ScanOutcome.INFECTED);

        String second = scrape();
        assertThat(sample(second, "finora_security_rate_limit_refused_total", "scope=\"auth_global\"") - refused)
                .isEqualTo(1.0);
        assertThat(sample(second, "finora_security_webhook_signature_rejected_total", "provider=\"setu\"") - rejected)
                .isEqualTo(1.0);
        assertThat(sample(second, "finora_security_upload_scan_total", "outcome=\"infected\"") - infected)
                .isEqualTo(1.0);
    }
}
