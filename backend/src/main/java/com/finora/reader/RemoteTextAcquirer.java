package com.finora.reader;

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
        return client.read(fileBytes, password, mode, lane);
    }

    /** Only a routed reader has OCR, so only it can take a second look. */
    @Override
    public Optional<AcquiredDocument> secondLook(byte[] fileBytes, String password) {
        return ReaderProtocol.MODE_ROUTED.equals(mode) ? client.secondLook(fileBytes, password) : Optional.empty();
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
