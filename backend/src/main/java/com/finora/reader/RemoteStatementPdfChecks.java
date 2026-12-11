package com.finora.reader;

import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.pdf.PdfPageRenderer;
import com.finora.imports.pdf.StatementPdfChecks;

import java.util.Set;
import java.util.function.Supplier;

/**
 * {@link StatementPdfChecks} answered by the reader service (FYN-04 phase 2), so the API opens no
 * customer PDF. All on the reader's checks lane: their own slots and a 60 s deadline, so an upload's
 * password check never waits behind long imports or is refused "busy" because two are running.
 *
 * <p>When the reader cannot be reached, {@link StatementReaderUnavailableException} goes up: an
 * upload is answered "busy, try again" (503) rather than letting a locked file into the queue
 * unchecked. When the reader stops a check at its deadline, the answer is the one the local check
 * gives for a file that fails to open for a reason other than a password: not a password problem,
 * left to the import, which meets the same deadline and says "took too long to read".
 */
public final class RemoteStatementPdfChecks implements StatementPdfChecks {

    /** The codes {@code ReaderServer.forViewing} gives the original view's code-less refusals. */
    private static final Set<ErrorCode> VIEWING_REFUSALS =
            Set.of(ErrorCode.NOT_FOUND, ErrorCode.IMPORT_PDF_PASSWORD_REQUIRED, ErrorCode.IMPORT_CORRUPT_PDF);

    private final ReaderClient client;

    public RemoteStatementPdfChecks(ReaderClient client) {
        this.client = client;
    }

    @Override
    public boolean needsPassword(byte[] pdf) {
        try {
            return client.inspect(pdf, null, ReaderClient.Lane.CHECKS).needsPassword();
        } catch (StatementReaderTimeoutException e) {
            return false;
        }
    }

    @Override
    public boolean opensWith(byte[] pdf, String password) {
        try {
            ReaderProtocol.Inspection inspection = client.inspect(pdf, password, ReaderClient.Lane.CHECKS);
            // PDFBox ignores a password given for a file that needs none, so that file opens with it.
            return !inspection.needsPassword() || Boolean.TRUE.equals(inspection.opensWithPassword());
        } catch (StatementReaderTimeoutException e) {
            return true;
        }
    }

    @Override
    public byte[] unlockedCopy(byte[] pdf, String password) {
        return client.unlock(pdf, password);
    }

    @Override
    public int pageCount(byte[] pdf) {
        return forViewing(() -> client.pageCount(pdf));
    }

    @Override
    public byte[] renderPage(byte[] pdf, int pageNumber) {
        // A negative number cannot be put in the reader's query; it is not in any document either.
        if (pageNumber < 0) throw new ApiException(org.springframework.http.HttpStatus.NOT_FOUND, PdfPageRenderer.NO_SUCH_PAGE);
        return forViewing(() -> client.renderPage(pdf, pageNumber));
    }

    /** The reader's coded refusals back to the code-less status and message the local view throws. */
    private static <T> T forViewing(Supplier<T> view) {
        try {
            return view.get();
        } catch (ApiException refused) {
            if (refused.getStatus() != null && VIEWING_REFUSALS.contains(refused.getCode())) {
                throw new ApiException(refused.getStatus(), refused.getMessage());
            }
            throw refused;
        } catch (StatementReaderTimeoutException e) {
            throw PdfPageRenderer.couldNotOpen("it took too long to open");
        }
    }
}
