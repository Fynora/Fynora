package com.finora.repository;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.QuickNote;
import com.finora.entity.QuickNote.PaidWith;
import com.finora.entity.User;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** {@code quick_notes} (V402) over real Postgres: one note per save, and what removing a note leaves behind. */
class QuickNoteStoreIT extends AbstractIntegrationTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 12, 31);

    @Autowired private QuickNoteStore notes;
    @Autowired private UserRepository userRepository;
    @Autowired private JdbcTemplate jdbc;
    private final List<UUID> madeUsers = new ArrayList<>();

    @AfterEach
    void cleanUp() {
        for (UUID id : madeUsers) jdbc.update("DELETE FROM quick_notes WHERE user_id = ?", id);
        madeUsers.clear();
    }

    private UUID customer() {
        User user = new User();
        user.setEmail("quick-note-repo-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant");
        user.setFullName("Quick Note IT Customer");
        user.setRole("USER");
        user.setPhoneVerified(true);
        UUID id = userRepository.save(user).getId();
        madeUsers.add(id);
        return id;
    }

    private QuickNote save(UUID userId, String amount, String words, PaidWith paidWith, String key) {
        return notes.insertOrFind(userId, new BigDecimal(amount), words, paidWith, TODAY, key);
    }

    private List<Map<String, Object>> rows(UUID userId) {
        return jdbc.queryForList("SELECT * FROM quick_notes WHERE user_id = ?", userId);
    }

    @Test
    void insertThenFindLiveReturnsIt() {
        UUID user = customer();

        QuickNote saved = save(user, "250.00", "chai", PaidWith.BANK, "k1");

        assertThat(notes.findLive(user)).singleElement().satisfies(n -> {
            assertThat(n.id()).isEqualTo(saved.id());
            assertThat(n.userId()).isEqualTo(user);
            assertThat(n.amount()).isEqualByComparingTo("250.00");
            assertThat(n.words()).isEqualTo("chai");
            assertThat(n.paidWith()).isEqualTo(PaidWith.BANK);
            assertThat(n.noteDate()).isEqualTo(TODAY);
            assertThat(n.createdAt()).isNotNull();
            assertThat(n.deletedAt()).isNull();
        });
    }

    @Test
    void sameKeyTwiceReturnsOneRowWithTheSameId() {
        UUID user = customer();

        QuickNote first = save(user, "250.00", "chai", PaidWith.BANK, "k1");
        QuickNote second = save(user, "999.00", "something else", PaidWith.CASH, "k1");

        assertThat(second.id()).isEqualTo(first.id());
        assertThat(second.amount()).isEqualByComparingTo("250.00");
        assertThat(second.words()).isEqualTo("chai");
        assertThat(notes.countLive(user)).isEqualTo(1);
    }

    @Test
    void sameKeyForAnotherPersonIsAnotherNote() {
        UUID one = customer();
        UUID two = customer();

        QuickNote first = save(one, "250.00", "chai", PaidWith.BANK, "shared-key");
        QuickNote second = save(two, "80.00", "auto", PaidWith.CASH, "shared-key");

        assertThat(second.id()).isNotEqualTo(first.id());
        assertThat(notes.findLive(two)).singleElement().satisfies(n -> assertThat(n.words()).isEqualTo("auto"));
        assertThat(notes.findLive(one)).singleElement().satisfies(n -> assertThat(n.words()).isEqualTo("chai"));
    }

    @Test
    void nullKeyAlwaysInserts() {
        UUID user = customer();

        save(user, "10.00", "a", PaidWith.BANK, null);
        save(user, "10.00", "a", PaidWith.BANK, null);

        assertThat(notes.countLive(user)).isEqualTo(2);
    }

    @Test
    void findByKeyFindsOnlyThisPersonsNote() {
        UUID one = customer();
        UUID two = customer();
        QuickNote saved = save(one, "250.00", "chai", PaidWith.BANK, "k1");

        assertThat(notes.findByKey(one, "k1")).map(QuickNote::id).contains(saved.id());
        assertThat(notes.findByKey(two, "k1")).isEmpty();
        assertThat(notes.findByKey(one, "other")).isEmpty();
    }

    @Test
    void findLiveListsTheNewestDayFirstThenTheNewestSave() {
        UUID user = customer();
        QuickNote older = notes.insertOrFind(user, new BigDecimal("1.00"), "older day", PaidWith.BANK, TODAY.minusDays(1), null);
        QuickNote first = save(user, "2.00", "today first", PaidWith.BANK, null);
        QuickNote second = save(user, "3.00", "today second", PaidWith.BANK, null);
        jdbc.update("UPDATE quick_notes SET created_at = created_at + interval '1 second' WHERE id = ?", second.id());

        assertThat(notes.findLive(user)).extracting(QuickNote::id).containsExactly(second.id(), first.id(), older.id());
    }

    @Test
    void updateChangesOnlyThisPersonsLiveNote() {
        UUID owner = customer();
        UUID other = customer();
        QuickNote saved = save(owner, "250.00", "chai", PaidWith.BANK, "k1");

        Optional<QuickNote> refused = notes.update(saved.id(), other, new BigDecimal("1.00"), "stolen", PaidWith.CASH, TODAY);

        assertThat(refused).isEmpty();
        assertThat(notes.findLive(owner)).singleElement().satisfies(n -> {
            assertThat(n.amount()).isEqualByComparingTo("250.00");
            assertThat(n.words()).isEqualTo("chai");
        });

        Optional<QuickNote> changed = notes.update(saved.id(), owner, new BigDecimal("300.50"), "chai and bun",
                PaidWith.CASH, TODAY.minusDays(2));

        assertThat(changed).hasValueSatisfying(n -> {
            assertThat(n.id()).isEqualTo(saved.id());
            assertThat(n.amount()).isEqualByComparingTo("300.50");
            assertThat(n.words()).isEqualTo("chai and bun");
            assertThat(n.paidWith()).isEqualTo(PaidWith.CASH);
            assertThat(n.noteDate()).isEqualTo(TODAY.minusDays(2));
        });
    }

    @Test
    void removeBlanksTheWordsAndHidesTheRow() {
        UUID user = customer();
        QuickNote saved = save(user, "250.00", "chai", PaidWith.BANK, "k1");

        assertThat(notes.remove(saved.id(), user, Instant.now())).isTrue();

        assertThat(rows(user)).singleElement().satisfies(row -> {
            assertThat(row.get("words")).isEqualTo("");
            assertThat(row.get("deleted_at")).isNotNull();
        });
        assertThat(notes.findLive(user)).isEmpty();
        assertThat(notes.remove(saved.id(), user, Instant.now())).isFalse();
        assertThat(notes.update(saved.id(), user, new BigDecimal("1.00"), "back", PaidWith.BANK, TODAY)).isEmpty();
    }

    @Test
    void removeRefusesAnotherPersonsNote() {
        UUID owner = customer();
        UUID other = customer();
        QuickNote saved = save(owner, "250.00", "chai", PaidWith.BANK, "k1");

        assertThat(notes.remove(saved.id(), other, Instant.now())).isFalse();
        assertThat(notes.findLive(owner)).hasSize(1);
    }

    @Test
    void sameKeyAfterRemoveReturnsTheRemovedRowAndInsertsNothing() {
        UUID user = customer();
        QuickNote saved = save(user, "250.00", "chai", PaidWith.BANK, "k1");
        notes.remove(saved.id(), user, Instant.now());

        QuickNote repeat = save(user, "250.00", "chai", PaidWith.BANK, "k1");

        assertThat(repeat.id()).isEqualTo(saved.id());
        assertThat(repeat.deletedAt()).isNotNull();
        assertThat(rows(user)).hasSize(1);
        assertThat(notes.findLive(user)).isEmpty();
    }

    @Test
    void theCountAndTheDownloadLeaveOutRemovedNotes() {
        UUID user = customer();
        save(user, "250.00", "chai", PaidWith.BANK, "k1");
        save(user, "80.50", "auto", PaidWith.CASH, "k2");
        QuickNote removed = save(user, "1000.00", "gone", PaidWith.BANK, "k3");
        notes.remove(removed.id(), user, Instant.now());

        assertThat(notes.countLive(user)).isEqualTo(2);
        assertThat(notes.findByUserId(user)).extracting(QuickNote::words).containsExactlyInAnyOrder("chai", "auto");
    }

    @Test
    void findOwnFindsThisPersonsNoteRemovedOrNotAndNobodyElses() {
        UUID owner = customer();
        UUID other = customer();
        QuickNote live = save(owner, "250.00", "chai", PaidWith.BANK, "k1");
        QuickNote removed = save(owner, "80.00", "auto", PaidWith.CASH, "k2");
        notes.remove(removed.id(), owner, Instant.now());

        assertThat(notes.findOwn(live.id(), owner)).get().extracting(QuickNote::deletedAt).isNull();
        assertThat(notes.findOwn(removed.id(), owner)).get().extracting(QuickNote::deletedAt).isNotNull();
        assertThat(notes.findOwn(live.id(), other)).isEmpty();
        assertThat(notes.findOwn(UUID.randomUUID(), owner)).isEmpty();
    }

    /** Only rows removed before the cutoff go. A live note goes never, however old; a fresh removal stays. */
    @Test
    void eraseRemovedBeforeDeletesOnlyOldRemovedRows() {
        UUID user = customer();
        Instant now = Instant.now();
        QuickNote oldLive = save(user, "250.00", "kept", PaidWith.BANK, "k1");
        QuickNote longGone = save(user, "80.00", "auto", PaidWith.CASH, "k2");
        QuickNote justGone = save(user, "40.00", "bus", PaidWith.CASH, "k3");
        jdbc.update("UPDATE quick_notes SET created_at = now() - interval '400 days' WHERE id = ?", oldLive.id());
        notes.remove(longGone.id(), user, now.minus(31, java.time.temporal.ChronoUnit.DAYS));
        notes.remove(justGone.id(), user, now.minus(29, java.time.temporal.ChronoUnit.DAYS));

        int erased = notes.eraseRemovedBefore(now.minus(30, java.time.temporal.ChronoUnit.DAYS));

        assertThat(erased).isGreaterThanOrEqualTo(1);
        assertThat(rows(user)).extracting(row -> row.get("id")).containsExactlyInAnyOrder(oldLive.id(), justGone.id());
        assertThat(notes.findLive(user)).extracting(QuickNote::words).containsExactly("kept");
    }

    /** Once the row is gone, the same key makes a new note: nothing is left for it to match. */
    @Test
    void afterTheRowIsErasedTheSameKeyIsANewNote() {
        UUID user = customer();
        Instant now = Instant.now();
        QuickNote first = save(user, "250.00", "chai", PaidWith.BANK, "k1");
        notes.remove(first.id(), user, now.minus(31, java.time.temporal.ChronoUnit.DAYS));
        notes.eraseRemovedBefore(now.minus(30, java.time.temporal.ChronoUnit.DAYS));

        QuickNote again = save(user, "250.00", "chai", PaidWith.BANK, "k1");

        assertThat(again.id()).isNotEqualTo(first.id());
        assertThat(again.deletedAt()).isNull();
        assertThat(notes.findLive(user)).hasSize(1);
    }

    @Test
    void hardDeleteByUserIdRemovesEveryRowOfThatPersonOnly() {
        UUID leaving = customer();
        UUID staying = customer();
        save(leaving, "250.00", "chai", PaidWith.BANK, "k1");
        QuickNote removed = save(leaving, "80.00", "auto", PaidWith.CASH, "k2");
        notes.remove(removed.id(), leaving, Instant.now());
        save(staying, "40.00", "bus", PaidWith.CASH, "k1");

        assertThat(notes.hardDeleteByUserId(leaving)).isEqualTo(2);

        assertThat(rows(leaving)).isEmpty();
        assertThat(rows(staying)).hasSize(1);
    }

    @Test
    void theDatabaseRefusesAnAmountOfZero() {
        UUID user = customer();

        assertThatThrownBy(() -> jdbc.update(
                "INSERT INTO quick_notes (user_id, amount, paid_with, note_date) VALUES (?, 0, 'BANK', ?)", user, TODAY))
                .isInstanceOf(DataIntegrityViolationException.class);
    }
}
