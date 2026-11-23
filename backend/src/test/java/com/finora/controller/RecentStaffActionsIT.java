package com.finora.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.AdminUserDataReadAuditInterceptor;
import com.finora.security.JwtService;
import com.finora.service.AuditService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The admin home's "recent admin actions": staff actions only, the staff member named, never a
 * customer, and no flood of sign-ins or "opened a customer's data" reads. The audit table is shared
 * with every other IT, so assertions look only at rows by this test's own admin. Every value is
 * synthetic.
 */
class RecentStaffActionsIT extends AbstractIntegrationTest {

    private static final String PATH = "/api/v1/admin/audit-logs/recent-staff-actions";

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private AuditService auditService;
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void listsStaffActionsWithTheStaffName_newestFirst_andNeverACustomer() throws Exception {
        String adminName = "Recent Actions Admin " + UUID.randomUUID().toString().substring(0, 8);
        String customerName = "Recent Actions Customer " + UUID.randomUUID().toString().substring(0, 8);
        User admin = user("SUPER_ADMIN", adminName);
        User customer = user("USER", customerName);

        auditService.record(customer.getId(), "USER_LOGIN", "User", customer.getId());
        auditService.record(admin.getId(), "USER_LOGIN", "User", admin.getId());
        auditService.record(customer.getId(), "USER_INTERNAL_ACCOUNT_SET", "User", customer.getId(),
                Map.of("internal", true, "setBy", admin.getId().toString()));
        auditService.record(admin.getId(), AdminUserDataReadAuditInterceptor.ACTION, "User", customer.getId());
        auditService.record(admin.getId(), "BANK_UPDATED", "Bank", UUID.randomUUID());
        // Looks, not changes: a ticket opened, a list of customers read, an attachment downloaded,
        // a held import viewed. A re-opened review is a change and stays.
        auditService.record(customer.getId(), "SUPPORT_TICKET_VIEWED", "SupportTicket", UUID.randomUUID(),
                Map.of("actorId", admin.getId().toString()));
        auditService.record(admin.getId(), AdminUserDataReadAuditInterceptor.LISTED_ACTION, "User", null);
        auditService.record(customer.getId(), "SUPPORT_TICKET_ATTACHMENT_DOWNLOADED", "SupportTicket", UUID.randomUUID(),
                Map.of("actorId", admin.getId().toString()));
        auditService.record(admin.getId(), "HELD_IMPORT_VIEWED", "ImportJob", UUID.randomUUID());
        auditService.record(admin.getId(), "TRUST_REVIEW_REOPENED", "HeldStatement", UUID.randomUUID());

        ResponseEntity<String> response = get(admin);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode data = mapper.readTree(response.getBody()).get("data");
        assertThat(data.size()).isLessThanOrEqualTo(8);
        List<String> mine = new ArrayList<>();
        data.forEach(row -> {
            if (adminName.equals(row.get("actorName").asText())) mine.add(row.get("action").asText());
        });
        assertThat(mine).containsExactly("TRUST_REVIEW_REOPENED", "BANK_UPDATED", "USER_INTERNAL_ACCOUNT_SET");
        assertThat(response.getBody()).doesNotContain(customerName).doesNotContain(customer.getEmail())
                .doesNotContain(customer.getId().toString());
    }

    /** Eight of the same action in a row by one admin (a bulk mark) read as one entry, "x8", so
     *  the list still has room for other things staff did. */
    @Test
    void repeatsInARowMergeIntoOneEntryWithACount() throws Exception {
        String adminName = "Recent Actions Repeat " + UUID.randomUUID().toString().substring(0, 8);
        User admin = user("SUPER_ADMIN", adminName);
        auditService.record(admin.getId(), "BANK_UPDATED", "Bank", UUID.randomUUID());
        for (int i = 0; i < 3; i++) {
            User customer = user("USER", "Recent Actions Marked " + i);
            auditService.record(customer.getId(), "USER_INTERNAL_ACCOUNT_SET", "User", customer.getId(),
                    Map.of("internal", true, "setBy", admin.getId().toString()));
        }

        JsonNode data = mapper.readTree(get(admin).getBody()).get("data");

        List<String> mine = new ArrayList<>();
        data.forEach(row -> {
            if (adminName.equals(row.get("actorName").asText())) {
                mine.add(row.get("action").asText() + " x" + row.get("count").asInt());
            }
        });
        assertThat(mine).containsExactly("USER_INTERNAL_ACCOUNT_SET x3", "BANK_UPDATED x1");
    }

    @Test
    void aCustomerCannotRead() {
        assertThat(get(user("USER", "Recent Actions Plain User")).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
    }

    private User user(String role, String name) {
        User user = new User();
        user.setEmail("recent-staff-actions-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName(name);
        user.setRole(role);
        user.setAccountScope("USER".equals(role) ? User.SCOPE_USER : User.SCOPE_ADMIN);
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    private ResponseEntity<String> get(User as) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, as));
        return restTemplate.exchange(PATH, HttpMethod.GET, new HttpEntity<>(headers), String.class);
    }
}
