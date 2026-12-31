package com.finora.notes;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * A quick note is not a payment. This test keeps it that way by reading the source: the only files that may name
 * the notes table, its classes or its switch are the ones listed here. Anything that adds up money (totals,
 * balances, reports, budgets, insights, the AI's context) is absent from the list, so it cannot read a note
 * without this test failing first.
 *
 * <p>It is a list on purpose. A new file that needs notes has to be added here by hand, where a reviewer sees it.
 */
class QuickNoteIsolationTest {

    private static final Path MAIN = Path.of("src/main");
    private static final Pattern NAMES_A_NOTE = Pattern.compile("quick_notes|QuickNote|QUICK_NOTES|quickNote");

    private static final Set<String> ALLOWED = Set.of(
            // The feature itself.
            "java/com/finora/entity/QuickNote.java",
            "java/com/finora/repository/QuickNoteStore.java",
            "java/com/finora/notes/QuickNoteDto.java",
            "java/com/finora/notes/QuickNoteService.java",
            "java/com/finora/notes/QuickNoteController.java",
            // Deletes what is left of removed notes after 90 days. Deletes only; reads nothing out.
            "java/com/finora/notes/QuickNoteRemovedSweep.java",
            // Gives that job its name on the admin jobs page. Names the job, reads nothing.
            "java/com/finora/observability/jobs/BackgroundJobCatalog.java",
            "resources/db/migration/V402__quick_notes.sql",
            // Tells the phone whether the switch is on. Reads the switch, never a note.
            "java/com/finora/controller/EntitlementController.java",
            // The customer's own copy of their data, and the removal of it with their account. Neither adds anything up.
            "java/com/finora/dto/DataExportDto.java",
            "java/com/finora/service/DataExportService.java",
            "java/com/finora/service/AccountPurgeSweepService.java");

    @Test
    void onlyTheNotesFeatureNamesANote() throws IOException {
        Set<String> found = new TreeSet<>();
        try (Stream<Path> files = Files.walk(MAIN)) {
            for (Path file : (Iterable<Path>) files.filter(Files::isRegularFile)::iterator) {
                if (namesANote(file)) found.add(MAIN.relativize(file).toString().replace('\\', '/'));
            }
        }

        assertThat(found)
                .as("Quick notes are not payments. A file that adds up money must not read them. "
                        + "If this file is part of the notes feature, add it to ALLOWED here.")
                .containsExactlyInAnyOrderElementsOf(ALLOWED);
    }

    private static boolean namesANote(Path file) throws IOException {
        byte[] bytes = Files.readAllBytes(file);
        // ISO-8859-1 maps every byte, so a binary resource cannot make the read fail; the names are plain ASCII.
        return NAMES_A_NOTE.matcher(new String(bytes, StandardCharsets.ISO_8859_1)).find();
    }
}
