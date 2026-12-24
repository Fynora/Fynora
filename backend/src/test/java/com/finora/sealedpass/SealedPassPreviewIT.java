package com.finora.sealedpass;

import com.fasterxml.jackson.databind.JsonNode;
import com.finora.entity.User;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import java.time.Instant;
import java.time.temporal.ChronoUnit;

import static org.assertj.core.api.Assertions.assertThat;

/** What anyone holding a link can see, signed out. */
class SealedPassPreviewIT extends SealedPassTestBase {

    private JsonNode look(String code) {
        ResponseEntity<String> response = call(HttpMethod.GET, "/api/v1/passes/" + code, null, null);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        return data(response);
    }

    private void assertClosed(String code) {
        JsonNode seen = look(code);
        assertThat(seen.get("open").asBoolean()).isFalse();
        seen.fields().forEachRemaining(f -> {
            if (!f.getKey().equals("open")) assertThat(f.getValue().isNull()).as(f.getKey()).isTrue();
        });
    }

    @Test
    void anOpenPassShowsOnlyTheSendersFirstName() {
        User sender = user("Asha Verma", true);
        statementImport(sender, 3, false);
        SealedPass pass = pass(sender);

        ResponseEntity<String> response = call(HttpMethod.GET, "/api/v1/passes/" + pass.getCode(), null, null);

        JsonNode seen = data(response);
        assertThat(seen.get("open").asBoolean()).isTrue();
        assertThat(seen.get("senderFirstName").asText()).isEqualTo("Asha");
        assertThat(seen.get("question").asText()).isEqualTo("SMALL_PAYMENTS");
        assertThat(seen.get("friendDays").asInt()).isEqualTo(30);
        assertThat(seen.get("senderDays").asInt()).isEqualTo(30);
        assertThat(seen.get("lastDay").isNull()).isFalse();
        assertThat(response.getBody()).doesNotContain("Verma", sender.getEmail(), sender.getId().toString());
    }

    @Test
    void aClosedPassNeverSaysWhy() {
        SealedPass expired = pass(sender());
        jdbc.update("UPDATE sealed_passes SET expires_at = ? WHERE id = ?",
                java.sql.Timestamp.from(Instant.now().minus(1, ChronoUnit.MINUTES)), expired.getId());
        SealedPass claimed = pass(sender());
        jdbc.update("UPDATE sealed_passes SET claimed_at = now() WHERE id = ?", claimed.getId());
        User suspended = sender();
        SealedPass suspendedPass = pass(suspended);
        jdbc.update("UPDATE users SET status = 'SUSPENDED' WHERE id = ?", suspended.getId());

        assertClosed(SealedPassCodes.next());
        assertClosed(expired.getCode());
        assertClosed(claimed.getCode());
        assertClosed(suspendedPass.getCode());

        SealedPass open = pass(sender());
        flag(false);
        assertClosed(open.getCode());
    }

    @Test
    void seenKeepsTheFirstTime() {
        SealedPass pass = pass(sender());

        assertThat(call(HttpMethod.POST, "/api/v1/passes/" + pass.getCode() + "/seen", null, "{\"step\":\"OPENED\"}")
                .getStatusCode()).isEqualTo(HttpStatus.OK);
        Instant first = reload(pass).getOpenedAt();
        assertThat(first).isNotNull();
        assertThat(reload(pass).getNotReadyAt()).isNull();
        call(HttpMethod.POST, "/api/v1/passes/" + pass.getCode() + "/seen", null, "{\"step\":\"OPENED\"}");
        call(HttpMethod.POST, "/api/v1/passes/" + pass.getCode() + "/seen", null, "{\"step\":\"NOT_READY\"}");

        assertThat(reload(pass).getOpenedAt()).isEqualTo(first);
        assertThat(reload(pass).getNotReadyAt()).isNotNull();
    }

    @Test
    void everythingElseUnderPassesStillNeedsSignIn() {
        for (String path : new String[] {"mine", "answer"}) {
            assertThat(call(HttpMethod.GET, "/api/v1/passes/" + path, null, null).getStatusCode()).as(path)
                    .isEqualTo(HttpStatus.UNAUTHORIZED);
        }
        assertThat(call(HttpMethod.POST, "/api/v1/passes/claim", null, "{\"code\":\"K7MPXRT4WD\"}").getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    /** Guessing codes is slow: 60 looks an hour from one address, and marking one seen counts too. */
    @Test
    void lookingIsLimitedButNotForAWholeMobileNetwork() {
        for (int i = 0; i < 599; i++) look("K7MPXRT4WD");
        call(HttpMethod.POST, "/api/v1/passes/K7MPXRT4WD/seen", null, "{\"step\":\"OPENED\"}");

        assertThat(call(HttpMethod.GET, "/api/v1/passes/K7MPXRT4WD", null, null).getStatusCode())
                .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
    }
}
