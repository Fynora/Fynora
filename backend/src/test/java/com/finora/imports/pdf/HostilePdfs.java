package com.finora.imports.pdf;

import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.common.PDStream;
import org.apache.pdfbox.pdmodel.encryption.AccessPermission;
import org.apache.pdfbox.pdmodel.encryption.StandardProtectionPolicy;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.pdmodel.graphics.form.PDFormXObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.Deflater;
import java.util.zip.DeflaterOutputStream;

/** Small PDFs that unpack to a lot: what somebody would send the free converter to hurt it. */
public final class HostilePdfs {

    public static final String TEXT = "BT /F1 9 Tf 40 700 Td (A) Tj ET\n";

    private HostilePdfs() {}

    /** One page whose content is {@code unit} repeated to {@code megabytes}. */
    public static byte[] page(int megabytes, String unit, String password) throws IOException {
        try (PDDocument document = new PDDocument()) {
            PDPage page = newPage(document);
            page.setContents(repeated(new PDStream(document), megabytes, unit));
            return saved(document, password);
        }
    }

    /** One page that draws one form {@code times} times; the form's content is {@code unit} repeated. */
    public static byte[] form(int megabytes, String unit, int times) throws IOException {
        try (PDDocument document = new PDDocument()) {
            PDPage page = newPage(document);
            PDFormXObject form = new PDFormXObject(repeated(new PDStream(document), megabytes, unit));
            form.setBBox(PDRectangle.A4);
            form.setResources(page.getResources());
            page.getResources().put(COSName.getPDFName("X1"), form);
            PDStream contents = new PDStream(document);
            try (OutputStream out = contents.createOutputStream(COSName.FLATE_DECODE)) {
                out.write("/X1 Do\n".repeat(times).getBytes(StandardCharsets.US_ASCII));
            }
            page.setContents(contents);
            return saved(document, null);
        }
    }

    /** The document's catalog sits in an object stream that unpacks to {@code megabytes}: unpacked by
     *  the first thing anyone does with a PDF, opening it. */
    public static byte[] objectStream(int megabytes, String unit) throws IOException {
        ByteArrayOutputStream packed = new ByteArrayOutputStream();
        try (DeflaterOutputStream out = new DeflaterOutputStream(packed, new Deflater(9))) {
            out.write("1 0 <</Type/Catalog/Pages 2 0 R/X[".getBytes(StandardCharsets.US_ASCII));
            write(out, megabytes, unit);
            out.write("]>>".getBytes(StandardCharsets.US_ASCII));
        }
        ByteArrayOutputStream pdf = new ByteArrayOutputStream();
        put(pdf, "%PDF-1.5\n");
        int pages = pdf.size();
        put(pdf, "2 0 obj\n<</Type/Pages/Kids[3 0 R]/Count 1>>\nendobj\n");
        int page = pdf.size();
        put(pdf, "3 0 obj\n<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>\nendobj\n");
        int objects = pdf.size();
        put(pdf, "4 0 obj\n<</Type/ObjStm/N 1/First 4/Length " + packed.size() + "/Filter/FlateDecode>>\nstream\n");
        pdf.write(packed.toByteArray());
        put(pdf, "\nendstream\nendobj\n");
        int xref = pdf.size();
        ByteArrayOutputStream entries = new ByteArrayOutputStream();
        for (int[] entry : new int[][]{{0, 0, 0}, {2, 4, 0}, {1, pages, 0}, {1, page, 0}, {1, objects, 0}, {1, xref, 0}}) {
            entries.write(entry[0]);
            for (int shift = 24; shift >= 0; shift -= 8) entries.write(entry[1] >> shift);
            entries.write(entry[2]);
        }
        put(pdf, "5 0 obj\n<</Type/XRef/Size 6/W[1 4 1]/Root 1 0 R/Length " + entries.size() + ">>\nstream\n");
        pdf.write(entries.toByteArray());
        put(pdf, "\nendstream\nendobj\nstartxref\n" + xref + "\n%%EOF");
        return pdf.toByteArray();
    }

    private static PDPage newPage(PDDocument document) {
        PDPage page = new PDPage(PDRectangle.A4);
        page.setResources(new PDResources());
        page.getResources().put(COSName.getPDFName("F1"), new PDType1Font(Standard14Fonts.FontName.HELVETICA));
        document.addPage(page);
        return page;
    }

    private static PDStream repeated(PDStream stream, int megabytes, String unit) throws IOException {
        try (OutputStream out = stream.createOutputStream(COSName.FLATE_DECODE)) {
            write(out, megabytes, unit);
        }
        return stream;
    }

    private static void write(OutputStream out, int megabytes, String unit) throws IOException {
        byte[] block = unit.repeat((1 << 20) / unit.length()).getBytes(StandardCharsets.US_ASCII);
        for (int i = 0; i < megabytes; i++) out.write(block);
    }

    private static byte[] saved(PDDocument document, String password) throws IOException {
        if (password != null) document.protect(new StandardProtectionPolicy("owner-" + password, password, new AccessPermission()));
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        document.save(out);
        return out.toByteArray();
    }

    private static void put(OutputStream out, String text) throws IOException {
        out.write(text.getBytes(StandardCharsets.US_ASCII));
    }
}
