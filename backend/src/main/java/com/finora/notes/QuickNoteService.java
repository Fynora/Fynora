package com.finora.notes;

import com.finora.entity.QuickNote;
import com.finora.exception.ApiException;
import com.finora.notes.QuickNoteDto.QuickNoteView;
import com.finora.notes.QuickNoteDto.QuickNotesPage;
import com.finora.notes.QuickNoteDto.QuickNoteSaveRequest;
import com.finora.repository.QuickNoteStore;
import com.finora.service.FeatureFlagService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Quick note: an amount and a few words typed at the moment of paying.
 * Design: docs/superpowers/specs/2026-12-31-quick-note-design.md.
 *
 * <p>A note is not a payment. This class touches {@code quick_notes} and nothing else: no account, no balance, no
 * transaction, no budget. QuickNoteIsolationTest fails the build if anything outside the notes feature reads a note.
 *
 * <p>The words are the person's own. They are never logged and never put in an exception message.
 *
 * <p>No method opens a transaction: each one changes the table with a single statement, and
 * {@link QuickNoteStore#insertOrFind} has to read a row another request has just committed.
 */
@Service
public class QuickNoteService {

    static final BigDecimal MAX_AMOUNT = new BigDecimal("99999999.99");
    static final int MAX_WORDS = 140;
    static final int MAX_KEY = 255;
    static final int MAX_LIVE_NOTES = 1000;
    /** How far back a note's date may be. A note is for now, or for something remembered from the last year. */
    static final int DAYS_BACK = 366;
    /** One day ahead, so a phone east of UTC, already on tomorrow's date, is not refused. */
    static final int DAYS_AHEAD = 1;

    private final QuickNoteStore notes;
    private final FeatureFlagService featureFlags;
    private final Clock clock;

    @Autowired
    public QuickNoteService(QuickNoteStore notes, FeatureFlagService featureFlags) {
        this(notes, featureFlags, Clock.systemUTC());
    }

    QuickNoteService(QuickNoteStore notes, FeatureFlagService featureFlags, Clock clock) {
        this.notes = notes;
        this.featureFlags = featureFlags;
        this.clock = clock;
    }

    /** One read: the total and the count are added up from the rows listed, so the three always agree. */
    public QuickNotesPage list(UUID userId) {
        requireOn();
        List<QuickNote> live = notes.findLive(userId);
        BigDecimal total = live.stream().map(QuickNote::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        return new QuickNotesPage(live.stream().map(QuickNoteView::from).toList(), total, live.size());
    }

    /**
     * Sending the same save again, with the same key, answers with the note the first one made and writes nothing,
     * even when that note has since been removed: a late repeat must not bring a removed note back. The answer then
     * has {@code removed} set.
     */
    public QuickNoteView create(UUID userId, QuickNoteSaveRequest request) {
        requireOn();
        Clean clean = clean(request, null);
        String key = key(request.idempotencyKey());
        if (key != null) {
            Optional<QuickNote> earlier = notes.findByKey(userId, key);
            if (earlier.isPresent()) return QuickNoteView.from(earlier.get());
        }
        // Checked after the repeat, so a repeat is never refused by the limit. Two saves at the very edge can both
        // pass; the limit is there to bound the list, and one note over does no harm.
        if (notes.countLive(userId) >= MAX_LIVE_NOTES) {
            throw new ApiException(HttpStatus.CONFLICT, "You have 1,000 notes. Remove some to add more.");
        }
        return QuickNoteView.from(notes.insertOrFind(userId, clean.amount(), clean.words(), request.paidWith(),
                request.noteDate(), key));
    }

    /**
     * The note is read first for one reason: the date it already has is allowed to stay, however old. Without that
     * a note could not be changed at all once it was more than a year old.
     */
    public QuickNoteView update(UUID userId, UUID id, QuickNoteSaveRequest request) {
        requireOn();
        QuickNote current = notes.findOwn(id, userId).filter(note -> note.deletedAt() == null)
                .orElseThrow(QuickNoteService::notFound);
        Clean clean = clean(request, current.noteDate());
        return notes.update(id, userId, clean.amount(), clean.words(), request.paidWith(), request.noteDate())
                .map(QuickNoteView::from).orElseThrow(QuickNoteService::notFound);
    }

    /**
     * Removing a note this person has already removed is not an error: it is Undo pressed twice, or pressed again
     * because the first answer never arrived, and the note is gone either way.
     */
    public void remove(UUID userId, UUID id) {
        requireOn();
        if (notes.remove(id, userId, clock.instant())) return;
        if (notes.findOwn(id, userId).isEmpty()) throw notFound();
    }

    private void requireOn() {
        if (!featureFlags.isEnabled(QuickNote.FLAG)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Quick notes are not available.");
        }
    }

    /** Another person's note and one that never existed look the same from outside. */
    private static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "Note not found.");
    }

    private record Clean(BigDecimal amount, String words) {}

    /** @param dateItHas the date the note already has, when this is a change; null for a new note. */
    private Clean clean(QuickNoteSaveRequest request, LocalDate dateItHas) {
        BigDecimal amount = request.amount();
        if (amount == null || amount.signum() <= 0 || amount.compareTo(MAX_AMOUNT) > 0
                || amount.stripTrailingZeros().scale() > 2) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Enter an amount between ₹0.01 and ₹9,99,99,999.99.");
        }
        String words = storable(request.words());
        if (words.codePointCount(0, words.length()) > MAX_WORDS) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Keep the words to 140 characters.");
        }
        if (request.paidWith() == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Choose bank or card, or cash.");
        }
        LocalDate today = LocalDate.now(clock);
        LocalDate date = request.noteDate();
        boolean chosenNow = date == null || !date.equals(dateItHas);
        if (chosenNow && (date == null || date.isBefore(today.minusDays(DAYS_BACK))
                || date.isAfter(today.plusDays(DAYS_AHEAD)))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Choose a date within the last year.");
        }
        // Exact: the scale check above means nothing is lost. 250.5 and 250.500 are both stored as 250.50.
        return new Clean(amount.setScale(2, RoundingMode.UNNECESSARY), words);
    }

    /**
     * One line of plain text: any run of whitespace becomes one space, and the ends are trimmed. Control characters
     * are dropped, and so are U+0000 and half of an emoji, which Postgres refuses: the person cannot see any of
     * them, and should not lose a note over one.
     */
    private static String storable(String words) {
        if (words == null) return "";
        StringBuilder kept = new StringBuilder(words.length());
        words.codePoints().forEach(c -> {
            if (Character.isWhitespace(c) || Character.isSpaceChar(c)) {
                if (kept.length() > 0 && kept.charAt(kept.length() - 1) != ' ') kept.append(' ');
            } else if (!Character.isISOControl(c) && Character.getType(c) != Character.SURROGATE) {
                kept.appendCodePoint(c);
            }
        });
        return kept.toString().strip();
    }

    /** Blank means none. The length is checked because the column is 255 wide and a longer key would be a 500. */
    private static String key(String raw) {
        if (raw == null || raw.isBlank()) return null;
        if (raw.length() > MAX_KEY) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Idempotency key can't exceed 255 characters");
        }
        return raw;
    }
}
