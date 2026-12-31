package com.finora.notes;

import com.finora.entity.QuickNote;
import com.finora.entity.QuickNote.PaidWith;
import com.finora.exception.ApiException;
import com.finora.notes.QuickNoteDto.QuickNoteView;
import com.finora.notes.QuickNoteDto.QuickNotesPage;
import com.finora.notes.QuickNoteDto.QuickNoteSaveRequest;
import com.finora.repository.QuickNoteStore;
import com.finora.service.FeatureFlagService;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** What a note may hold and when a save is refused. The table itself is QuickNoteStoreIT's. */
class QuickNoteServiceTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 12, 31);
    private static final Instant NOW = TODAY.atTime(10, 0).toInstant(ZoneOffset.UTC);
    private static final UUID USER = UUID.randomUUID();
    private static final String AMOUNT_MESSAGE = "Enter an amount between ₹0.01 and ₹9,99,99,999.99.";

    private QuickNoteStore notes;
    private FeatureFlagService flags;
    private QuickNoteService service;

    @BeforeEach
    void setUp() {
        notes = mock(QuickNoteStore.class);
        flags = mock(FeatureFlagService.class);
        when(flags.isEnabled(QuickNote.FLAG)).thenReturn(true);
        when(notes.findByKey(any(), any())).thenReturn(Optional.empty());
        when(notes.insertOrFind(any(), any(), any(), any(), any(), any())).thenAnswer(call -> new QuickNote(
                UUID.randomUUID(), call.getArgument(0), call.getArgument(1), call.getArgument(2), call.getArgument(3),
                call.getArgument(4), NOW, NOW, null));
        service = new QuickNoteService(notes, flags, Clock.fixed(NOW, ZoneOffset.UTC));
    }

    private static QuickNoteSaveRequest request(String amount, String words) {
        return new QuickNoteSaveRequest(amount == null ? null : new BigDecimal(amount), words, PaidWith.BANK, TODAY, "k1");
    }

    private static QuickNoteSaveRequest onDate(LocalDate date) {
        return new QuickNoteSaveRequest(new BigDecimal("10"), "x", PaidWith.BANK, date, "k1");
    }

    private static QuickNote liveNote(UUID id, LocalDate date) {
        return new QuickNote(id, USER, new BigDecimal("250.00"), "chai", PaidWith.BANK, date, NOW, NOW, null);
    }

    private static void refused(ThrowingCallable call, HttpStatus status, String message) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ApiException.class, e -> {
            assertThat(e.getStatus()).isEqualTo(status);
            assertThat(e.getMessage()).isEqualTo(message);
        });
    }

    private BigDecimal savedAmount() {
        ArgumentCaptor<BigDecimal> amount = ArgumentCaptor.forClass(BigDecimal.class);
        verify(notes).insertOrFind(eq(USER), amount.capture(), any(), any(), any(), any());
        return amount.getValue();
    }

    private String savedWords() {
        ArgumentCaptor<String> words = ArgumentCaptor.forClass(String.class);
        verify(notes).insertOrFind(eq(USER), any(), words.capture(), any(), any(), any());
        return words.getValue();
    }

    // ---- Amount ----

    @ParameterizedTest
    @CsvSource({"0", "0.00", "-1", "100000000.00", "1.234", "0.001"})
    void refusesAnAmountOutsideTheRange(String amount) {
        UUID id = UUID.randomUUID();
        when(notes.findOwn(id, USER)).thenReturn(Optional.of(liveNote(id, TODAY)));

        refused(() -> service.create(USER, request(amount, "chai")), HttpStatus.BAD_REQUEST, AMOUNT_MESSAGE);
        refused(() -> service.update(USER, id, request(amount, "chai")), HttpStatus.BAD_REQUEST, AMOUNT_MESSAGE);
        verify(notes, never()).insertOrFind(any(), any(), any(), any(), any(), any());
        verify(notes, never()).update(any(), any(), any(), any(), any(), any());
    }

    @Test
    void refusesAMissingAmount() {
        refused(() -> service.create(USER, request(null, "chai")), HttpStatus.BAD_REQUEST, AMOUNT_MESSAGE);
    }

    @ParameterizedTest
    @CsvSource({"0.01", "99999999.99"})
    void acceptsTheSmallestAndLargestAmount(String amount) {
        QuickNoteView saved = service.create(USER, request(amount, "chai"));

        assertThat(saved.amount()).isEqualByComparingTo(amount);
        assertThat(savedAmount()).isEqualByComparingTo(amount);
    }

    /** 250.500 is 250.50: the zeros a phone or a JSON writer adds are not extra decimal places. */
    @Test
    void storesTwoDecimalPlacesWhateverZerosCameWithTheAmount() {
        service.create(USER, request("250.500", "chai"));

        assertThat(savedAmount()).isEqualTo(new BigDecimal("250.50"));
    }

    // ---- Words ----

    @Test
    void trimsAndCollapsesTheWords() {
        service.create(USER, request("250", "  chai   tapri \n"));

        assertThat(savedWords()).isEqualTo("chai tapri");
    }

    @Test
    void noWordsIsAnEmptyLine() {
        service.create(USER, request("250", null));

        assertThat(savedWords()).isEmpty();
    }

    /** Postgres refuses U+0000 and half of an emoji; the person cannot see either, so they are dropped, not refused. */
    @Test
    void dropsCharactersTheDatabaseCannotStore() {
        service.create(USER, request("250", "a\u0000b\u0007 \uD83D\uDE00 \uD83D"));

        assertThat(savedWords()).isEqualTo("ab \uD83D\uDE00");
    }

    @Test
    void refuses141CharactersAndAccepts140() {
        refused(() -> service.create(USER, request("250", "x".repeat(141))), HttpStatus.BAD_REQUEST,
                "Keep the words to 140 characters.");

        service.create(USER, request("250", "  " + "x".repeat(140) + "  "));
        assertThat(savedWords()).hasSize(140);
    }

    /** The column counts characters as Postgres does, so 140 emoji fit even though Java counts each as two. */
    @Test
    void countsAnEmojiAsOneCharacter() {
        service.create(USER, request("250", "\uD83D\uDE00".repeat(140)));

        assertThat(savedWords().codePointCount(0, savedWords().length())).isEqualTo(140);
    }

    // ---- Kind, date, key ----

    @Test
    void refusesAMissingKind() {
        refused(() -> service.create(USER, new QuickNoteSaveRequest(new BigDecimal("10"), "x", null, TODAY, "k1")),
                HttpStatus.BAD_REQUEST, "Choose bank or card, or cash.");
    }

    @Test
    void acceptsADateOneDayAheadAnd366DaysBackAndRefusesOneDayPastEach() {
        String message = "Choose a date within the last year.";

        service.create(USER, onDate(TODAY.plusDays(1)));
        service.create(USER, onDate(TODAY.minusDays(366)));

        refused(() -> service.create(USER, onDate(TODAY.plusDays(2))), HttpStatus.BAD_REQUEST, message);
        refused(() -> service.create(USER, onDate(TODAY.minusDays(367))), HttpStatus.BAD_REQUEST, message);
        refused(() -> service.create(USER, onDate(null)), HttpStatus.BAD_REQUEST, message);
    }

    @Test
    void aBlankKeyIsNoKey() {
        service.create(USER, new QuickNoteSaveRequest(new BigDecimal("10"), "x", PaidWith.BANK, TODAY, "   "));

        verify(notes).insertOrFind(eq(USER), any(), any(), any(), any(), eq(null));
        verify(notes, never()).findByKey(any(), any());
    }

    @Test
    void refusesAKeyLongerThanTheColumn() {
        refused(() -> service.create(USER, new QuickNoteSaveRequest(new BigDecimal("10"), "x", PaidWith.BANK, TODAY, "k".repeat(256))),
                HttpStatus.BAD_REQUEST, "Idempotency key can't exceed 255 characters");
    }

    // ---- The limit, and repeats ----

    @Test
    void refusesThe1001stNoteButARepeatOfAnEarlierSaveStillAnswers() {
        when(notes.countLive(USER)).thenReturn(1000L);
        QuickNote earlier = new QuickNote(UUID.randomUUID(), USER, new BigDecimal("250.00"), "chai", PaidWith.BANK, TODAY,
                NOW, NOW, null);
        when(notes.findByKey(USER, "earlier")).thenReturn(Optional.of(earlier));

        refused(() -> service.create(USER, request("10", "new")), HttpStatus.CONFLICT,
                "You have 1,000 notes. Remove some to add more.");
        QuickNoteView repeat = service.create(USER, new QuickNoteSaveRequest(new BigDecimal("250"), "chai", PaidWith.BANK, TODAY, "earlier"));

        assertThat(repeat.id()).isEqualTo(earlier.id());
        verify(notes, never()).insertOrFind(any(), any(), any(), any(), any(), any());
    }

    @Test
    void the1000thNoteIsSaved() {
        when(notes.countLive(USER)).thenReturn(999L);

        service.create(USER, request("10", "new"));

        verify(notes).insertOrFind(eq(USER), any(), any(), any(), any(), eq("k1"));
    }

    @Test
    void aSavedNoteIsNotMarkedRemoved() {
        assertThat(service.create(USER, request("250", "chai")).removed()).isFalse();
    }

    @Test
    void aRepeatWhoseNoteWasRemovedAnswersWithThatNoteAndWritesNothing() {
        QuickNote removed = new QuickNote(UUID.randomUUID(), USER, new BigDecimal("250.00"), "", PaidWith.BANK, TODAY,
                NOW, NOW, NOW);
        when(notes.findByKey(USER, "k1")).thenReturn(Optional.of(removed));

        QuickNoteView repeat = service.create(USER, request("250", "chai"));

        assertThat(repeat.id()).isEqualTo(removed.id());
        assertThat(repeat.removed()).isTrue();
        verify(notes, never()).insertOrFind(any(), any(), any(), any(), any(), any());
    }

    // ---- The list ----

    /** The total and the count come from the very rows that are listed, so the three can never disagree. */
    @Test
    void listsTheNotesWithTheirTotalAndCount() {
        QuickNote one = new QuickNote(UUID.randomUUID(), USER, new BigDecimal("250.00"), "chai", PaidWith.BANK, TODAY,
                NOW, NOW, null);
        QuickNote two = new QuickNote(UUID.randomUUID(), USER, new BigDecimal("80.50"), "auto", PaidWith.CASH, TODAY,
                NOW, NOW, null);
        when(notes.findLive(USER)).thenReturn(List.of(one, two));

        QuickNotesPage page = service.list(USER);

        assertThat(page.notes()).extracting(QuickNoteView::id).containsExactly(one.id(), two.id());
        assertThat(page.total()).isEqualByComparingTo("330.50");
        assertThat(page.count()).isEqualTo(2);
        verify(notes, never()).countLive(any());
    }

    @Test
    void anEmptyListHasAZeroTotal() {
        when(notes.findLive(USER)).thenReturn(List.of());

        QuickNotesPage page = service.list(USER);

        assertThat(page.notes()).isEmpty();
        assertThat(page.total()).isEqualByComparingTo("0");
        assertThat(page.count()).isZero();
    }

    // ---- Changing, removing, the switch ----

    /** The store finds nothing for another person's id, or for an id that was never a note. */
    @Test
    void updateAndRemoveOfSomeoneElsesNoteAnswer404() {
        UUID id = UUID.randomUUID();
        when(notes.findOwn(id, USER)).thenReturn(Optional.empty());
        when(notes.remove(eq(id), eq(USER), any())).thenReturn(false);

        refused(() -> service.update(USER, id, request("10", "x")), HttpStatus.NOT_FOUND, "Note not found.");
        refused(() -> service.remove(USER, id), HttpStatus.NOT_FOUND, "Note not found.");
        verify(notes, never()).update(any(), any(), any(), any(), any(), any());
    }

    @Test
    void aRemovedNoteCannotBeChanged() {
        UUID id = UUID.randomUUID();
        when(notes.findOwn(id, USER)).thenReturn(Optional.of(
                new QuickNote(id, USER, new BigDecimal("250.00"), "", PaidWith.BANK, TODAY, NOW, NOW, NOW)));

        refused(() -> service.update(USER, id, request("10", "x")), HttpStatus.NOT_FOUND, "Note not found.");
        verify(notes, never()).update(any(), any(), any(), any(), any(), any());
    }

    /** Removed in the moment between the read and the change: still a plain 404. */
    @Test
    void aNoteRemovedWhileItIsBeingChangedAnswers404() {
        UUID id = UUID.randomUUID();
        when(notes.findOwn(id, USER)).thenReturn(Optional.of(liveNote(id, TODAY)));
        when(notes.update(eq(id), eq(USER), any(), any(), any(), any())).thenReturn(Optional.empty());

        refused(() -> service.update(USER, id, request("10", "x")), HttpStatus.NOT_FOUND, "Note not found.");
    }

    /** Undo pressed twice, or again after a lost answer. */
    @Test
    void removingYourOwnRemovedNoteAgainIsNotAnError() {
        UUID id = UUID.randomUUID();
        when(notes.remove(id, USER, NOW)).thenReturn(false);
        when(notes.findOwn(id, USER)).thenReturn(Optional.of(
                new QuickNote(id, USER, new BigDecimal("250.00"), "", PaidWith.BANK, TODAY, NOW, NOW, NOW)));

        service.remove(USER, id);

        verify(notes).remove(id, USER, NOW);
    }

    /** The limit on dates is for a date being chosen now. A note keeps the date it has, however old it has grown. */
    @Test
    void aChangeKeepsAnOldDateButCannotMoveToAnotherOldOne() {
        UUID id = UUID.randomUUID();
        LocalDate old = TODAY.minusDays(400);
        when(notes.findOwn(id, USER)).thenReturn(Optional.of(liveNote(id, old)));
        when(notes.update(eq(id), eq(USER), any(), any(), any(), any())).thenReturn(Optional.of(liveNote(id, old)));
        String message = "Choose a date within the last year.";

        service.update(USER, id, onDate(old));

        verify(notes).update(id, USER, new BigDecimal("10.00"), "x", PaidWith.BANK, old);
        refused(() -> service.update(USER, id, onDate(old.minusDays(1))), HttpStatus.BAD_REQUEST, message);
        refused(() -> service.update(USER, id, onDate(TODAY.plusDays(2))), HttpStatus.BAD_REQUEST, message);
        refused(() -> service.update(USER, id, onDate(null)), HttpStatus.BAD_REQUEST, message);
        service.update(USER, id, onDate(TODAY));
        verify(notes).update(id, USER, new BigDecimal("10.00"), "x", PaidWith.BANK, TODAY);
    }

    /** A new note has no date of its own to keep, so an old date is refused however it is sent. */
    @Test
    void aNewNoteNeverGetsTheOldDateAllowance() {
        refused(() -> service.create(USER, onDate(TODAY.minusDays(400))), HttpStatus.BAD_REQUEST,
                "Choose a date within the last year.");
    }

    @Test
    void updateIgnoresTheKeyAndTheLimit() {
        UUID id = UUID.randomUUID();
        when(notes.countLive(USER)).thenReturn(1000L);
        when(notes.findOwn(id, USER)).thenReturn(Optional.of(liveNote(id, TODAY)));
        when(notes.update(eq(id), eq(USER), any(), any(), any(), any())).thenReturn(Optional.of(
                new QuickNote(id, USER, new BigDecimal("12.50"), "tea", PaidWith.CASH, TODAY, NOW, NOW, null)));

        QuickNoteView changed = service.update(USER, id,
                new QuickNoteSaveRequest(new BigDecimal("12.5"), " tea ", PaidWith.CASH, TODAY, "k".repeat(300)));

        assertThat(changed.words()).isEqualTo("tea");
        verify(notes).update(id, USER, new BigDecimal("12.50"), "tea", PaidWith.CASH, TODAY);
        verify(notes, never()).findByKey(any(), any());
    }

    @Test
    void removeUsesTheClock() {
        UUID id = UUID.randomUUID();
        when(notes.remove(id, USER, NOW)).thenReturn(true);

        service.remove(USER, id);

        verify(notes).remove(id, USER, NOW);
    }

    @Test
    void everyPathAnswers404WhileTheSwitchIsOff() {
        when(flags.isEnabled(QuickNote.FLAG)).thenReturn(false);
        String message = "Quick notes are not available.";

        refused(() -> service.list(USER), HttpStatus.NOT_FOUND, message);
        refused(() -> service.create(USER, request("10", "x")), HttpStatus.NOT_FOUND, message);
        refused(() -> service.update(USER, UUID.randomUUID(), request("10", "x")), HttpStatus.NOT_FOUND, message);
        refused(() -> service.remove(USER, UUID.randomUUID()), HttpStatus.NOT_FOUND, message);
        verifyNoInteractions(notes);
    }
}
