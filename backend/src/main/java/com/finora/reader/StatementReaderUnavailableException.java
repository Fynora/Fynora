package com.finora.reader;

/**
 * The statement reader service could not be asked: not reachable, busy, restarting, or answering
 * in a way the API does not understand. Says nothing about the document, so an import job that hits
 * it is retried on the normal backoff ({@code ExceptionClassifier} maps it to RETRY), and the
 * converter answers "busy, try again".
 */
public class StatementReaderUnavailableException extends RuntimeException {

    public StatementReaderUnavailableException(String message) {
        super(message);
    }

    public StatementReaderUnavailableException(String message, Throwable cause) {
        super(message, cause);
    }
}
