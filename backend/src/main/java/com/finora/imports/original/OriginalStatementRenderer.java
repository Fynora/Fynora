package com.finora.imports.original;

import com.finora.imports.pdf.PdfPageRenderer;
import com.finora.imports.pdf.StatementPdfChecks;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * Turns a held statement into what the admin portal shows: PNG page images for a PDF, text lines for
 * a CSV. The file itself is never sent. The PDF is opened by {@link StatementPdfChecks} -- the reader
 * service when it is switched on (FYN-04 phase 2) -- with the drawing in {@link PdfPageRenderer}.
 */
@Component
public class OriginalStatementRenderer {

    static final float SCALE = PdfPageRenderer.SCALE;
    static final long MAX_PIXELS = PdfPageRenderer.MAX_PIXELS;
    static final int MAX_CSV_LINES = 5_000;

    private final StatementPdfChecks pdf;

    public OriginalStatementRenderer(StatementPdfChecks pdf) {
        this.pdf = pdf;
    }

    public int pageCount(byte[] content) {
        return pdf.pageCount(content);
    }

    public byte[] renderPage(byte[] content, int pageNumber) {
        return pdf.renderPage(content, pageNumber);
    }

    public List<String> csvLines(byte[] csv) {
        return new String(csv, StandardCharsets.UTF_8).lines().limit(MAX_CSV_LINES).toList();
    }
}
