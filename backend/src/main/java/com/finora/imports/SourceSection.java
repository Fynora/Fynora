package com.finora.imports;

import com.finora.entity.StatementImport;
import com.finora.exception.ApiException;
import com.finora.repository.StatementImportRepository;
import org.springframework.http.HttpStatus;

import java.util.List;
import java.util.Objects;

/**
 * Which section of its file to re-read for a statement.
 *
 * <p>Normally {@link StatementImport#getSourceSectionIndex()}. But "Import again" used to save its
 * copy without that number, and a missing number is read as section 0: the copy of a PDF's second
 * account then offered the first account's transactions. For such a copy the number is taken from
 * the same file's other statements in the same account.
 */
public final class SourceSection {

    private SourceSection() {}

    /** The section to read, or null for a file with one account.
     *  @throws ApiException 409 when the file holds several accounts and nothing says which is this one's */
    public static Integer of(StatementImport statement, StatementImportRepository statements) {
        if (statement.getSourceSectionIndex() != null || statement.getContentHash() == null) {
            return statement.getSourceSectionIndex();
        }
        var sameFile = statements.findSectionsOfFile(statement.getUserId(), statement.getContentHash()).stream()
                .filter(k -> k.getSourceSectionIndex() != null).toList();
        List<Integer> ofThisAccount = sameFile.stream()
                .filter(k -> Objects.equals(k.getAccountId(), statement.getAccountId()))
                .map(StatementImportRepository.FileKey::getSourceSectionIndex).distinct().toList();
        if (ofThisAccount.size() == 1) return ofThisAccount.get(0);
        // Section 0 is what a missing number would read, and here it belongs to another account.
        boolean firstIsAnotherAccounts = sameFile.stream().anyMatch(k -> k.getSourceSectionIndex() == 0);
        if (ofThisAccount.size() > 1 || firstIsAnotherAccounts) {
            throw new ApiException(HttpStatus.CONFLICT,
                    "This file holds more than one account and we can't tell which one this statement is -- re-upload the file to import it fresh.");
        }
        return null;
    }
}
