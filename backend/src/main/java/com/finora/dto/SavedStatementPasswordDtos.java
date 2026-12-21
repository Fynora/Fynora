package com.finora.dto;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** Settings -> Saved statement passwords. Names which statements have a saved password; never the password. */
public final class SavedStatementPasswordDtos {

    private SavedStatementPasswordDtos() {}

    /** {@code displayTitle} and {@code displaySubtitle} are Fynora's name for the statement
     *  (StatementName); null when it cannot be named, when clients show {@code fileName}. */
    public record SavedStatementPassword(UUID statementImportId, String fileName, String accountName,
                                         LocalDate periodStart, LocalDate periodEnd, Instant savedAt,
                                         String displayTitle, String displaySubtitle) {}

    /** @param saveAvailable whether new passwords can be saved on this deployment; existing ones can always be removed */
    public record SavedStatementPasswordList(boolean saveAvailable, List<SavedStatementPassword> items) {}

    public record SavedStatementPasswordsRemoved(int removed) {}
}
