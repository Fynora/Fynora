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

    /** One note as the phone shows it. */
    public record NoteDto(UUID id, BigDecimal amount, String words, PaidWith paidWith, LocalDate noteDate,
                          Instant createdAt) {
        static NoteDto from(QuickNote note) {
            return new NoteDto(note.id(), note.amount(), note.words(), note.paidWith(), note.noteDate(), note.createdAt());
        }
    }

    /**
     * Every note the person can see, newest first.
     *
     * @param total the notes added up. Shown only beside the notes; it is not part of any other figure.
     */
    public record NotesPage(List<NoteDto> notes, BigDecimal total, long count) {}

    /**
     * A new note, or a change to one. Checked in QuickNoteService so one place holds every limit and its wording.
     *
     * @param noteDate       the day the person means, by their phone's own calendar
     * @param idempotencyKey names this save, so sending it twice makes one note. Ignored on a change.
     */
    public record SaveRequest(BigDecimal amount, String words, PaidWith paidWith, LocalDate noteDate,
                              String idempotencyKey) {}
}
