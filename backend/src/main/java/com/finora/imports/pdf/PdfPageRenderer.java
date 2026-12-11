package com.finora.imports.pdf;

import com.finora.exception.ApiException;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.encryption.InvalidPasswordException;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.springframework.http.HttpStatus;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;

/**
 * Page images of a held statement for the admin portal's original view. Moved out of {@code
 * OriginalStatementRenderer} (FYN-04 phase 2) so the reader service can run exactly this code.
 * Messages name no content: a cause is named by class only.
 */
public final class PdfPageRenderer {

    private PdfPageRenderer() {}

    /** 1.5 times a PDF point: an A4 page comes out about 893 pixels wide, readable on a laptop. */
    public static final float SCALE = 1.5f;
    /** A page larger than this is scaled down, so one odd page cannot exhaust memory. */
    public static final long MAX_PIXELS = 4_000_000L;

    /** Said when a page number is not in the document. */
    public static final String NO_SUCH_PAGE = "That page is not in this statement.";
    /** Said when the document is locked: a saved password that fails is refused earlier, by the queue. */
    public static final String LOCKED = "This statement is password-protected and no password is saved.";

    public static int pageCount(byte[] pdf) {
        try (PDDocument doc = Loader.loadPDF(pdf)) {
            return doc.getNumberOfPages();
        } catch (IOException e) {
            throw unreadable(e);
        }
    }

    public static byte[] renderPage(byte[] pdf, int pageNumber) {
        try (PDDocument doc = Loader.loadPDF(pdf)) {
            if (pageNumber < 1 || pageNumber > doc.getNumberOfPages()) {
                throw new ApiException(HttpStatus.NOT_FOUND, NO_SUCH_PAGE);
            }
            PDRectangle box = doc.getPage(pageNumber - 1).getCropBox();
            float scale = SCALE;
            double pixels = (double) box.getWidth() * SCALE * box.getHeight() * SCALE;
            if (pixels > MAX_PIXELS) scale = (float) (SCALE * Math.sqrt(MAX_PIXELS / pixels));
            BufferedImage image = new PDFRenderer(doc).renderImage(pageNumber - 1, scale, ImageType.RGB);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            ImageIO.write(image, "png", out);
            return out.toByteArray();
        } catch (IOException e) {
            throw unreadable(e);
        }
    }

    /** The 409 for a document that will not open, by class name only. */
    public static ApiException couldNotOpen(String causeName) {
        return new ApiException(HttpStatus.CONFLICT,
                "The statement could not be opened for viewing (" + causeName + ").");
    }

    private static ApiException unreadable(IOException e) {
        if (e instanceof InvalidPasswordException) {
            return new ApiException(HttpStatus.CONFLICT, LOCKED);
        }
        return couldNotOpen(e.getClass().getSimpleName());
    }
}
