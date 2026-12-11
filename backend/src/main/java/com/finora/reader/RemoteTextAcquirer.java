package com.finora.reader;

import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.pdf.acquisition.AcquiredDocument;
import com.finora.imports.pdf.acquisition.DocumentTextAcquirer;

import java.util.Optional;

/**
 * A {@link DocumentTextAcquirer} that asks the reader service instead of opening the PDF here
 * (FYN-04). Everything downstream of acquisition -- table finding, rules, verification, saving --
 * is unchanged and still runs in the API on the text this returns.
 *
 * <p>{@code supports} answers locally from the first bytes, the same magic-number question
 * {@code NativePdfAcquirer} asks; it opens nothing.
 *
 * <p>On the import lane, the reader stopping a document at its deadline (504) is the same event as
 * an import running past its own parse deadline, so it surfaces as {@link
 * ErrorCode#IMPORT_PARSE_TIMED_OUT}: the person sees "took too long to read" and the job worker holds
 * it for triage, exactly as for a parse stopped in this process. The converter lane keeps the bare
 * {@link StatementReaderTimeoutException}; the converter answers its anonymous visitors with its own
 * {@code CONVERT_*} codes, never an import code.
 */
public final class RemoteTextAcquirer implements DocumentTextAcquirer {

    private static final byte[] PDF_MAGIC = {'%', 'P', 'D', 'F'};

    private final ReaderClient client;
    private final String mode;
    private final ReaderClient.Lane lane;

    public RemoteTextAcquirer(ReaderClient client, String mode) {
        this(client, mode, ReaderClient.Lane.IMPORT);
    }

    public RemoteTextAcquirer(ReaderClient client, String mode, ReaderClient.Lane lane) {
        this.client = client;
        this.mode = mode;
        this.lane = lane;
    }

    @Override
    public AcquiredDocument acquire(byte[] fileBytes, String password) {
        try {
            return client.read(fileBytes, password, mode, lane);
        } catch (StatementReaderTimeoutException e) {
            throw asImportTimeout(e);
        }
    }

    /** Only a routed reader has OCR, so only it can take a second look. */
    @Override
    public Optional<AcquiredDocument> secondLook(byte[] fileBytes, String password) {
        if (!ReaderProtocol.MODE_ROUTED.equals(mode)) return Optional.empty();
        try {
            return client.secondLook(fileBytes, password);
        } catch (StatementReaderTimeoutException e) {
            throw asImportTimeout(e);
        }
    }

    private RuntimeException asImportTimeout(StatementReaderTimeoutException e) {
        if (lane != ReaderClient.Lane.IMPORT) return e;
        ApiException timedOut = new ApiException(ErrorCode.IMPORT_PARSE_TIMED_OUT,
                "The statement reader stopped reading this statement at its deadline.");
        timedOut.initCause(e);
        return timedOut;
    }

    @Override
    public boolean supports(byte[] fileBytes) {
        if (fileBytes == null || fileBytes.length < PDF_MAGIC.length) return false;
        for (int i = 0; i < PDF_MAGIC.length; i++) {
            if (fileBytes[i] != PDF_MAGIC[i]) return false;
        }
        return true;
    }
}
