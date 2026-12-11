package com.finora.imports.pdf;

import java.io.IOException;

/**
 * The short "open and check" questions the API asks of a statement PDF outside of reading its text
 * (FYN-04 phase 2): does it need a password, does this one open it, an unlocked copy for staff, and
 * page images for the original view.
 *
 * <p>Two implementations, picked once at startup by {@code TextAcquisitionConfig}: {@link
 * LocalStatementPdfChecks} opens the PDF in this process; {@code RemoteStatementPdfChecks} asks the
 * reader service, so the API opens no customer PDF at all. Both answer the same way for the same
 * file -- the reader runs the local implementation.
 */
public interface StatementPdfChecks {

    /**
     * Whether opening the document with no password fails for want of one. A file that fails to open
     * for any other reason answers false: not a password problem, left to the import to classify.
     * See {@link PdfTextExtractor#needsPassword}.
     */
    boolean needsPassword(byte[] pdf);

    /**
     * Whether {@code password} opens the document. A document that fails to open for any other
     * reason answers true, leaving it to the import. See {@link PdfTextExtractor#opensWith}.
     */
    boolean opensWith(byte[] pdf, String password);

    /**
     * The document with its protection removed, in memory, never stored. A wrong password is
     * {@code IMPORT_PDF_PASSWORD_INVALID}. See {@link PdfTextExtractor#unlockedCopy}.
     */
    byte[] unlockedCopy(byte[] pdf, String password) throws IOException;

    /** Page count for the original view; a document that will not open is a 409. See {@link PdfPageRenderer}. */
    int pageCount(byte[] pdf);

    /** One page as a PNG for the original view (1-based); a page not in the document is a 404. */
    byte[] renderPage(byte[] pdf, int pageNumber);
}
