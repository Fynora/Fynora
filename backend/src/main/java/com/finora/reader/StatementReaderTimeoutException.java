package com.finora.reader;

/**
 * The reader service gave up on this document: it ran past the reader's own deadline. Unlike
 * {@link StatementReaderUnavailableException} this is about the document, so it is not retried on
 * the normal backoff. {@code ExceptionClassifier} leaves it unrecognised (retry once, then hold for
 * an operator), the same treatment as any other parser failure nobody has named yet.
 */
public class StatementReaderTimeoutException extends RuntimeException {

    public StatementReaderTimeoutException(String message) {
        super(message);
    }
}
