package com.finora.security.crossuser;

import com.finora.entity.QuickNote;
import com.finora.entity.QuickNote.PaidWith;
import com.finora.repository.QuickNoteStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** FYN-16: {@code QuickNoteController}, {@code /api/v1/notes/{id}}. A note is the person's own words. */
class QuickNoteCrossUserIT extends CrossUserRefusalSupport {

    @Autowired private QuickNoteStore notes;

    private QuickNote ownersNote;
    private final String ownersWords = "Owner note " + UUID.randomUUID();
    private final LocalDate today = LocalDate.now(ZoneOffset.UTC);

    @BeforeEach
    void storeTheOwnersNote() {
        ownersNote = notes.insertOrFind(owner.getId(), new BigDecimal("250.00"), ownersWords, PaidWith.BANK, today, null);
    }

    private Map<String, Object> change() {
        return Map.of("amount", "1.00", "words", "taken over", "paidWith", "CASH", "noteDate", today.toString());
    }

    @Test
    void anotherCustomerCannotChangeTheNote() {
        assertRefused(call(intruder, HttpMethod.PUT, "/api/v1/notes/" + ownersNote.id(), change()), ownersWords);

        assertThat(notes.findLive(owner.getId())).singleElement().satisfies(n -> {
            assertThat(n.words()).isEqualTo(ownersWords);
            assertThat(n.amount()).isEqualByComparingTo("250.00");
            assertThat(n.paidWith()).isEqualTo(PaidWith.BANK);
        });
        assertReached(call(owner, HttpMethod.PUT, "/api/v1/notes/" + ownersNote.id(), change()));
        assertThat(notes.findLive(owner.getId())).singleElement().satisfies(n -> assertThat(n.words()).isEqualTo("taken over"));
    }

    @Test
    void anotherCustomerCannotRemoveTheNote() {
        assertRefused(call(intruder, HttpMethod.DELETE, "/api/v1/notes/" + ownersNote.id()), ownersWords);

        assertThat(notes.findLive(owner.getId())).singleElement().satisfies(n -> assertThat(n.words()).isEqualTo(ownersWords));
        assertReached(call(owner, HttpMethod.DELETE, "/api/v1/notes/" + ownersNote.id()));
        assertThat(notes.findLive(owner.getId())).isEmpty();
    }

    /**
     * The owner may remove their note twice without an error. That must not reach anyone else: for another customer
     * a removed note answers as a note that never existed does, whatever they send.
     */
    @Test
    void anotherCustomerLearnsNothingAboutARemovedNote() {
        String path = "/api/v1/notes/" + ownersNote.id();
        assertThat(call(owner, HttpMethod.DELETE, path).getStatusCode().value()).isEqualTo(200);
        assertThat(call(owner, HttpMethod.DELETE, path).getStatusCode().value()).isEqualTo(200);

        assertThat(call(intruder, HttpMethod.DELETE, path).getStatusCode().value()).isEqualTo(404);
        assertThat(call(intruder, HttpMethod.PUT, path, change()).getStatusCode().value()).isEqualTo(404);
        // A body that would be refused for its own note: the other customer still learns only "not found".
        assertThat(call(intruder, HttpMethod.PUT, path, Map.of("amount", "-1")).getStatusCode().value()).isEqualTo(404);
    }

    @Test
    void anotherCustomerDoesNotSeeTheNoteInTheirList() throws Exception {
        ResponseEntity<String> theirs = call(intruder, HttpMethod.GET, "/api/v1/notes");

        assertThat(theirs.getStatusCode().value()).isEqualTo(200);
        assertThat(theirs.getBody()).doesNotContain(ownersWords, ownersNote.id().toString());
        assertThat(json.readTree(theirs.getBody()).get("data").get("count").asInt()).isZero();
        assertThat(json.readTree(theirs.getBody()).get("data").get("total").decimalValue()).isEqualByComparingTo("0");
        assertThat(call(owner, HttpMethod.GET, "/api/v1/notes").getBody()).contains(ownersWords);
    }

    /** Sending the owner's own key does not reach the owner's note: a key names a save only for the person who sent it. */
    @Test
    void anotherCustomerSendingTheSameKeyGetsTheirOwnNote() throws Exception {
        QuickNote keyed = notes.insertOrFind(owner.getId(), new BigDecimal("75.00"), ownersWords + " keyed", PaidWith.CASH,
                today, "shared-key");

        ResponseEntity<String> theirs = call(intruder, HttpMethod.POST, "/api/v1/notes", Map.of(
                "amount", "9.00", "words", "mine", "paidWith", "BANK", "noteDate", today.toString(),
                "idempotencyKey", "shared-key"));

        assertThat(theirs.getStatusCode().value()).as(theirs.getBody()).isEqualTo(200);
        assertThat(theirs.getBody()).doesNotContain(ownersWords, keyed.id().toString());
        assertThat(json.readTree(theirs.getBody()).get("data").get("words").asText()).isEqualTo("mine");
        assertThat(notes.findByKey(owner.getId(), "shared-key")).hasValueSatisfying(n ->
                assertThat(n.words()).isEqualTo(ownersWords + " keyed"));
    }
}
