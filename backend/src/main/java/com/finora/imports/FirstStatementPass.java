package com.finora.imports;

import java.util.UUID;

/**
 * What the import pipeline knows about sealed passes (com.finora.sealedpass): that a person's first
 * statement can be of any length, and that somebody wants to hear when a statement is saved.
 */
public interface FirstStatementPass {

    /** Whether this person's next statement is the first one their pass covers. */
    boolean liftsLengthLimit(UUID userId);

    /** Called after a confirm has committed. Whatever happens here, the statement is saved. */
    void statementSaved(UUID userId);
}
