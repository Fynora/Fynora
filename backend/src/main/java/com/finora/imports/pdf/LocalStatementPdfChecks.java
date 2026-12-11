package com.finora.imports.pdf;

import java.io.ByteArrayInputStream;
import java.io.IOException;

/** {@link StatementPdfChecks} answered by opening the PDF in this process. */
public final class LocalStatementPdfChecks implements StatementPdfChecks {

    @Override
    public boolean needsPassword(byte[] pdf) {
        return PdfTextExtractor.needsPassword(new ByteArrayInputStream(pdf));
    }

    @Override
    public boolean opensWith(byte[] pdf, String password) {
        return PdfTextExtractor.opensWith(new ByteArrayInputStream(pdf), password);
    }

    @Override
    public byte[] unlockedCopy(byte[] pdf, String password) throws IOException {
        return PdfTextExtractor.unlockedCopy(pdf, password);
    }

    @Override
    public int pageCount(byte[] pdf) {
        return PdfPageRenderer.pageCount(pdf);
    }

    @Override
    public byte[] renderPage(byte[] pdf, int pageNumber) {
        return PdfPageRenderer.renderPage(pdf, pageNumber);
    }
}
