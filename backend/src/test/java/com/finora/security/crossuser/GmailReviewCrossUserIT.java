package com.finora.security.crossuser;

import com.finora.entity.ImportSession;
import com.finora.repository.ImportSessionRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * FYN-16: {@code GmailReviewController}, {@code /api/v1/integrations/google/gmail/review/{sessionId}}:
 * approving or discarding a receipt found in the customer's mailbox. Gmail sync is paused in the
 * product, but the endpoints are mapped and reachable, so they are covered.
 */
class GmailReviewCrossUserIT extends CrossUserRefusalSupport {

    @Autowired private ImportSessionRepository sessions;

    private ImportSession ownersReceipt;
    private final String ownersFileName = "owner-receipt-" + UUID.randomUUID() + ".eml";

    @BeforeEach
    void storeTheOwnersPendingReceipt() {
        ImportSession session = new ImportSession();
        session.setUserId(owner.getId());
        session.setFileName(ownersFileName);
        session.setFileContent("receipt".getBytes(StandardCharsets.UTF_8));
        session.setStagedRowsJson("[]");
        session.setSource(ImportSession.SOURCE_GMAIL);
        session.setExpiresAt(Instant.now().plus(1, ChronoUnit.DAYS));
        ownersReceipt = sessions.saveAndFlush(session);
    }

    private String path(String action) {
        return "/api/v1/integrations/google/gmail/review/" + ownersReceipt.getId() + "/" + action;
    }

    @Test
    void anotherCustomerCannotApproveTheReceipt() {
        assertRefused(call(intruder, HttpMethod.POST, path("approve"), Map.of()), ownersFileName);

        assertThat(sessions.findById(ownersReceipt.getId())).isPresent();
        // The owner gets past the ownership check and then a deliberate 500 from
        // GmailReviewService.onlyStagedRow: this fixture stages no row, and the real Gmail path
        // always stages exactly one. Measured 2026-12-10; any status but 401/403/404/405 proves the
        // ownership check let the owner through.
        assertReached(call(owner, HttpMethod.POST, path("approve"), Map.of()));
    }

    @Test
    void anotherCustomerCannotDiscardTheReceipt() {
        assertRefused(call(intruder, HttpMethod.POST, path("reject")), ownersFileName);

        assertThat(sessions.findById(ownersReceipt.getId())).isPresent();
        assertReached(call(owner, HttpMethod.POST, path("reject")));
    }
}
