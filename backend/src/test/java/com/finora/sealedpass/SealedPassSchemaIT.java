package com.finora.sealedpass;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.repository.UserRepository;
import com.finora.service.FeatureFlagService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class SealedPassSchemaIT extends AbstractIntegrationTest {

    @Autowired private SealedPassRepository passes;
    @Autowired private UserRepository users;
    @Autowired private FeatureFlagService featureFlags;
    @Autowired private JdbcTemplate jdbc;

    @Test
    void theSwitchStartsOff() {
        assertThat(jdbc.queryForObject("SELECT enabled FROM feature_flags WHERE key = 'SEALED_PASS'", Boolean.class))
                .isFalse();
        assertThat(featureFlags.isEnabled(SealedPass.FLAG)).isFalse();
    }

    @Test
    void aSavedPassReadsBackTheSame() {
        User sender = new User();
        sender.setEmail("sealed-pass-schema-it-" + UUID.randomUUID() + "@example.com");
        sender.setPasswordHash("irrelevant-for-this-test");
        sender.setFullName("Sealed Pass IT");
        sender = users.save(sender);
        Instant made = Instant.parse("2026-12-24T06:00:00Z");
        String code = SealedPassCodes.next();

        passes.saveAndFlush(new SealedPass(sender.getId(), code, SealedPassQuestion.EATING_OUT, 60, 0, made,
                made.plusSeconds(60)));

        SealedPass read = passes.findByCode(code).orElseThrow();
        assertThat(read.getSenderUserId()).isEqualTo(sender.getId());
        assertThat(read.getQuestion()).isEqualTo(SealedPassQuestion.EATING_OUT);
        assertThat(read.getFriendDays()).isEqualTo(60);
        assertThat(read.getSenderDays()).isZero();
        assertThat(read.getCreatedAt()).isEqualTo(made);
        assertThat(read.getExpiresAt()).isEqualTo(made.plusSeconds(60));
        assertThat(read.getClaimedAt()).isNull();
    }

    /** NotificationType has no copy of its own: a type with no template row dead-letters. */
    @Test
    void bothMessagesHaveEmailAndPushCopy() {
        for (String type : new String[] {"SEALED_PASS_USED", "SEALED_PASS_PLUS_STARTED"}) {
            assertThat(jdbc.queryForList("SELECT channel FROM notification_templates WHERE type = ? AND active",
                    String.class, type)).containsExactlyInAnyOrder("EMAIL", "PUSH");
        }
    }
}
