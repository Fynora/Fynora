package com.finora.reader;

/**
 * The reader service gave up on this document: it ran past the reader's own deadline. Unlike
 * {@link StatementReaderUnavailableException} this is about the document, so it is not retried on
 * the normal backoff. On the import lane {@link RemoteTextAcquirer} turns it into
 * {@code IMPORT_PARSE_TIMED_OUT}, the same answer as a parse stopped by this process's own deadline;
 * the converter maps it to {@code CONVERT_FAILED}.
 */
public class StatementReaderTimeoutException extends RuntimeException {

    public StatementReaderTimeoutException(String message) {
        super(message);
    }
}
