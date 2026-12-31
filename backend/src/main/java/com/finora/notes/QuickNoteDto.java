package com.finora.notes;

import com.finora.entity.QuickNote;
import com.finora.entity.QuickNote.PaidWith;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** What the notes paths take and give back. */
public final class QuickNoteDto {

    private QuickNoteDto() {}

    /**
     * One note as the phone shows it.
     *
     * @param removed true only in the answer to a save that arrived again after the person removed the note. The
     *                note is not in the list and its words are gone; the phone must not show it as saved.
     */
    public record QuickNoteView(UUID id, BigDecimal amount, String words, PaidWith paidWith, LocalDate noteDate,
                                Instant createdAt, boolean removed) {
        static QuickNoteView from(QuickNote note) {
            return new QuickNoteView(note.id(), note.amount(), note.words(), note.paidWith(), note.noteDate(),
                    note.createdAt(), note.deletedAt() != null);
        }
    }

    /**
     * Every note the person can see, newest first.
     *
     * @param total the notes added up. Shown only beside the notes; it is not part of any other figure.
     */
    public record QuickNotesPage(List<QuickNoteView> notes, BigDecimal total, long count) {}

    /**
     * A new note, or a change to one. Checked in QuickNoteService so one place holds every limit and its wording.
     *
     * @param noteDate       the day the person means, by their phone's own calendar. A new date has to be within
     *                       the last year; a change that leaves the date as it is keeps it, however old
     * @param idempotencyKey names this save, so sending it twice makes one note. Ignored on a change.
     */
    public record QuickNoteSaveRequest(BigDecimal amount, String words, PaidWith paidWith, LocalDate noteDate,
                                       String idempotencyKey) {}
}
