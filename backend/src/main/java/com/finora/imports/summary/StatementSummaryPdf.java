package com.finora.imports.summary;

import com.finora.util.Rupees;
import org.apache.fontbox.ttf.TTFParser;
import org.apache.fontbox.ttf.TrueTypeFont;
import org.apache.pdfbox.io.RandomAccessReadBuffer;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDDocumentInformation;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;

import java.awt.Color;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Lays out the Fynora statement summary PDF (design note
 * docs/superpowers/specs/2026-12-21-statement-names-and-summary-pdf-design.md, Part 3). Pure: it
 * gets every figure in {@link Content} and reads nothing itself, so it is tested without a
 * database. The bank's own PDF is never touched; this is a separate document Fynora makes.
 *
 * <p>Look: a near-black cover band ("Midnight", Sid 2026-12-21) over the apps' own light theme
 * (frontend/src/index.css) -- figures without boxes, graphite, Manrope for headings and large figures,
 * Inter for text, money in green and money out red as in the apps, and the premium green only on the
 * plan badge, the one place the brand uses it.
 *
 * <p>Text the bundled fonts cannot draw is never dropped silently (decision D2): a row's description
 * falls back to Fynora's merchant name, and failing that the drawable part is printed followed by
 * "(full text in the app)". The same marker applies to any other text (account and category names
 * the person typed).
 */
public final class StatementSummaryPdf {

    /** Printed after text that had characters the font cannot draw. */
    static final String NOT_DRAWN_MARK = "(full text in the app)";
    static final String NOT_ON_STATEMENT = "Not on statement";
    static final String DIFFERENCE_NOTE_START = "These figures do not add up to the closing balance";
    static final String REPLACED_NOTE = "This statement was replaced by a later upload of the same period, "
            + "so its transactions no longer count in your reports.";

    private static final PDRectangle PAGE_SIZE = PDRectangle.A4;
    private static final float MARGIN = 48;
    private static final float FOOTER_TOP = 50;

    // frontend/src/index.css, light theme.
    private static final Color INK = new Color(22, 21, 19);            // --color-ink
    private static final Color GRAPHITE = new Color(38, 42, 51);       // --color-primary
    private static final Color MUTED = new Color(0x6B, 0x6A, 0x65);    // --color-muted
    private static final Color BORDER = new Color(0xE3, 0xE2, 0xDE);   // --color-border
    private static final Color SURFACE = new Color(0xEF, 0xEE, 0xEB);  // --color-surface
    private static final Color STRIPE = new Color(0xFA, 0xF9, 0xF7);   // a step lighter than paper
    private static final Color MONEY_IN = new Color(0x14, 0x7B, 0x3A); // --color-success
    private static final Color MONEY_OUT = new Color(0xB9, 0x1C, 0x1C); // --color-danger

    // The cover band at the top of page 1: "Midnight", chosen by Sid on 2026-12-21 from four looks
    // (midnight, Fynora green, classic white, paper). Near-black from the apps' --color-primary-dark,
    // the plan badge in the apps' bright premium green (--color-premium-fixed) so it reads on black.
    private static final Color BAND = new Color(0x15, 0x17, 0x1C);       // --color-primary-dark
    private static final Color BAND_TEXT = Color.WHITE;
    private static final Color BAND_MUTED = new Color(0xA9, 0xA7, 0xA0);
    private static final Color BAND_EDGE = null;                         // null: no line under the band
    private static final Color BADGE = new Color(0x34, 0xA7, 0x88);      // --color-premium-fixed
    private static final Color BADGE_TEXT = new Color(0x08, 0x23, 0x1C);
    private static final Color LOGO_RING = Color.WHITE;                  // the dark logo tile on a dark band
    private static final Color BAR = BAND;                               // category bars

    private static final String[] MONTHS =
            {"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};
    private static final int TOP_CATEGORIES = 6;
    private static final int MAX_DESCRIPTION_LINES = 4;
    private static final float TRACKING = 0.7f;

    /** One transaction as Fynora holds it now, edits included; statement order. */
    public record Row(LocalDate date, String description, String merchant, String category,
                      BigDecimal amount, boolean moneyIn) {}

    /** Spending in one category, by the Reports page's rule. */
    public record CategoryLine(String name, BigDecimal amount) {}

    /**
     * Everything printed. {@code bankName} null means the bank is not known ("your bank"). The
     * "as shown on your statement" figures are null when the statement did not print them.
     * {@code planBadge} is the plan's name for the top-right badge ("PLUS", "PREMIUM"), or null for none.
     * {@code replaced}: a later upload of the same period replaced this statement, so its rows no
     * longer count in reports (they are SUPERSEDED); the page says so instead of "No spending".
     */
    public record Content(String title, String subtitle, String accountName, String bankName,
                          LocalDate periodStart, LocalDate periodEnd, boolean creditCard,
                          BigDecimal openingBalance, BigDecimal closingBalance,
                          BigDecimal totalAmountDue, LocalDate paymentDueDate,
                          List<Row> rows, List<CategoryLine> categories, LocalDate madeOn, String planBadge,
                          boolean replaced) {}

    private final byte[] regularFont;
    private final byte[] boldFont;
    private final byte[] displayFont;
    private final byte[] logo;

    /** {@code displayFont}: Manrope ExtraBold, for the title and large figures. */
    public StatementSummaryPdf(byte[] regularFont, byte[] boldFont, byte[] displayFont, byte[] logo) {
        this.regularFont = regularFont;
        this.boldFont = boldFont;
        this.displayFont = displayFont;
        this.logo = logo;
    }

    public byte[] render(Content c) {
        try (TrueTypeFont regularTtf = latinOnly(regularFont);
             TrueTypeFont boldTtf = latinOnly(boldFont);
             TrueTypeFont displayTtf = latinOnly(displayFont);
             PDDocument doc = new PDDocument()) {
            Writer w = new Writer(doc, PDType0Font.load(doc, regularTtf, true), PDType0Font.load(doc, boldTtf, true),
                    PDType0Font.load(doc, displayTtf, true),
                    logo == null ? null : PDImageXObject.createFromByteArray(doc, logo, "fynora-mark"),
                    runningHeader(c));
            w.firstPage();
            cover(w, c);
            notice(w, c);
            statementFigures(w, c);
            fynoraFigures(w, c);
            categories(w, c);
            transactions(w, c);
            w.close();
            footers(w, c.madeOn());
            info(doc, c);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            doc.save(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /**
     * The font with PDFBox's glyph substitution (GSUB) off. With it on, PDFBox runs the font's Latin
     * ligature rules through a regex for every word drawn: measured, that was 99% of the time, about
     * 1.5 s per 1,000 rows. The text here is Latin, digits and symbols only (neither font has
     * Indian-script glyphs; those go through the D2 fallback), and ligatures change nothing a reader needs.
     */
    private static TrueTypeFont latinOnly(byte[] fontBytes) throws IOException {
        TrueTypeFont ttf = new TTFParser().parse(new RandomAccessReadBuffer(fontBytes));
        ttf.setEnableGsub(false);
        return ttf;
    }

    // ---- sections ---------------------------------------------------------------------------

    /** The dark band across the top: brand, plan badge, the statement's Fynora name, its facts. */
    private void cover(Writer w, Content c) throws IOException {
        float pageWidth = PAGE_SIZE.getWidth();
        float top = PAGE_SIZE.getHeight();
        float right = MARGIN + w.width();

        // Measure the title first: the band grows with a long name.
        List<String> titleLines = w.wrap(w.display, 24, w.drawable(w.display, c.title()), w.width());
        // Brand row (40 + 52), title lines (30 each), subtitle (40), facts (21) and 20 below them.
        float bandHeight = 173 + titleLines.size() * 30;
        w.fill(BAND, 0, top - bandHeight, pageWidth, bandHeight);
        if (BAND_EDGE != null) w.line(BAND_EDGE, 0, top - bandHeight, pageWidth, top - bandHeight, 0.8f);

        float y = top - 40;
        float badgeBaseline = y - 15;
        float logoSize = 22;
        if (w.logo != null && LOGO_RING != null) w.roundedRect(LOGO_RING, MARGIN - 1.5f, y - logoSize - 1.5f, logoSize + 3, logoSize + 3, 6.5f);
        if (w.logo != null) w.cs.drawImage(w.logo, MARGIN, y - logoSize, logoSize, logoSize);
        float brandX = w.logo == null ? MARGIN : MARGIN + logoSize + 8;
        w.text(w.display, 13, BAND_TEXT, brandX, y - 16, "Fynora");
        // Right: "STATEMENT SUMMARY", then the person's plan badge when there is one.
        // The label is drawn before the badge's text so copied text reads "STATEMENT SUMMARY PLUS".
        String badge = c.planBadge() == null || c.planBadge().isBlank() ? null : w.drawable(w.bold, c.planBadge());
        float badgeWidth = badge == null ? 0 : w.trackedWidth(w.bold, 7, badge) + 14;
        float badgeX = right - badgeWidth;
        w.trackedRight(w.regular, 7.5f, BAND_MUTED, badge == null ? right : badgeX - 10, badgeBaseline, "STATEMENT SUMMARY");
        if (badge != null) {
            float badgeHeight = 15;
            w.roundedRect(BADGE, badgeX, badgeBaseline - 4.6f, badgeWidth, badgeHeight, badgeHeight / 2);
            w.tracked(w.bold, 7, BADGE_TEXT, badgeX + 7, badgeBaseline, badge);
        }

        y -= logoSize + 30;
        for (String line : titleLines) {
            w.displayText(24, BAND_TEXT, MARGIN, y - 22, line);
            y -= 30;
        }
        w.text(w.regular, 12, BAND_MUTED, MARGIN, y - 16, w.drawable(w.regular, c.subtitle()));
        y -= 40;

        // Facts: three columns, small caps label over the value.
        float col = w.width() / 3;
        String[][] facts = {
                {"ACCOUNT", c.accountName() == null ? "Not known" : c.accountName()},
                {"STATEMENT PERIOD", periodText(c.periodStart(), c.periodEnd())},
                {"PREPARED ON", date(c.madeOn())}};
        for (int i = 0; i < facts.length; i++) {
            float x = MARGIN + i * col;
            w.tracked(w.regular, 6.8f, BAND_MUTED, x, y - 7, facts[i][0]);
            String value = w.fitOneLine(w.bold, 9.5f, w.drawable(w.bold, facts[i][1]), col - 14);
            w.text(w.bold, 9.5f, BAND_TEXT, x, y - 21, value);
        }
        w.y = top - bandHeight - 22;
    }

    private void notice(Writer w, Content c) throws IOException {
        String bank = c.bankName() == null ? "your bank" : c.bankName();
        String text = "Fynora summary. Made from the transactions in Fynora for the statement you uploaded, "
                + "including any changes you made. Not issued or checked by " + bank + ". For an official "
                + "statement, use the original file or ask your bank."
                + (c.replaced() ? " " + REPLACED_NOTE : "");
        float size = 8.5f;
        float textX = MARGIN + 34;
        List<String> lines = w.wrap(w.regular, size, w.drawable(w.regular, text), w.width() - 46);
        float height = lines.size() * lineHeight(size) + 18;
        w.ensure(height + 10);
        w.roundedRect(STRIPE, MARGIN, w.y - height, w.width(), height, 6);
        w.roundedStroke(BORDER, MARGIN, w.y - height, w.width(), height, 6);
        // An "i" in a ring, drawn rather than taken from a font.
        float cx = MARGIN + 17;
        float cy = w.y - height / 2;
        w.circleStroke(MUTED, cx, cy, 6.5f, 0.8f);
        w.textCentered(w.bold, 8, MUTED, cx, cy - 2.9f, "i");
        float ty = w.y - 9 - size;
        for (String line : lines) {
            w.text(w.regular, size, MUTED, textX, ty, line);
            ty -= lineHeight(size);
        }
        w.y -= height + 24;
    }

    private void fynoraFigures(Writer w, Content c) throws IOException {
        BigDecimal in = BigDecimal.ZERO;
        BigDecimal out = BigDecimal.ZERO;
        for (Row r : c.rows()) {
            if (r.moneyIn()) in = in.add(r.amount());
            else out = out.add(r.amount());
        }
        w.caption("FROM YOUR TRANSACTIONS IN FYNORA", null);
        w.figures(new Card[] {
                // Nothing in or out is not news: ₹0.00 in ink, not in the money colours.
                new Card("Money in", Rupees.withPaise(in), in.signum() == 0 ? INK : MONEY_IN),
                new Card("Money out", Rupees.withPaise(out), out.signum() == 0 ? INK : MONEY_OUT),
                new Card("Transactions", String.valueOf(c.rows().size()), INK)});
        // A savings-type statement's own arithmetic: opening + in - out = closing. Only when the
        // statement printed both balances; a card statement's summary panel is a different sum
        // (see CreditCardStatementTotalsValidator), so no note is made for a card.
        if (!c.creditCard() && c.openingBalance() != null && c.closingBalance() != null && !c.rows().isEmpty()) {
            BigDecimal expected = c.openingBalance().add(in).subtract(out);
            BigDecimal difference = c.closingBalance().subtract(expected);
            if (difference.signum() != 0) {
                w.y -= 2;
                w.paragraph(w.regular, 8.5f, MUTED, MARGIN, w.width(), DIFFERENCE_NOTE_START + " on your statement (a "
                        + "difference of " + Rupees.withPaise(difference.abs()) + "). A transaction may have "
                        + "been changed, removed or not read.");
            }
        }
        w.y -= 20;
    }

    private void statementFigures(Writer w, Content c) throws IOException {
        w.caption("AS SHOWN ON YOUR STATEMENT", null);
        if (c.creditCard()) {
            w.figures(new Card[] {
                    new Card("Total amount due", money(c.totalAmountDue()), INK),
                    new Card("Payment due date", c.paymentDueDate() == null ? NOT_ON_STATEMENT : date(c.paymentDueDate()), INK)});
        } else {
            w.figures(new Card[] {
                    new Card("Opening balance", money(c.openingBalance()), INK),
                    new Card("Closing balance", money(c.closingBalance()), INK)});
        }
        w.y -= 20;
    }

    private void categories(Writer w, Content c) throws IOException {
        List<CategoryLine> lines = c.categories().stream().filter(l -> l.amount().signum() > 0).toList();
        w.caption("WHERE THE MONEY WENT", null);
        if (lines.isEmpty()) {
            w.paragraph(w.regular, 9.5f, MUTED, MARGIN, w.width(), c.replaced()
                    ? "Not counted: this statement was replaced by a later upload."
                    : "No spending on this statement.");
            w.y -= 20;
            return;
        }
        List<CategoryLine> shown = lines.subList(0, Math.min(TOP_CATEGORIES, lines.size()));
        BigDecimal total = lines.stream().map(CategoryLine::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal largest = shown.get(0).amount();
        float nameWidth = 150;
        // As wide as the largest amount needs (an amount can have 14 digits), never narrower than 92.
        float amountWidth = 92;
        for (CategoryLine line : shown) {
            amountWidth = Math.max(amountWidth, w.width(w.bold, 9.5f, Rupees.withPaise(line.amount())) + 12);
        }
        float shareWidth = 34;
        float barX = MARGIN + nameWidth;
        float barMax = w.width() - nameWidth - amountWidth - shareWidth - 12;
        for (CategoryLine line : shown) {
            w.ensure(20);
            float baseline = w.y - 10;
            w.text(w.regular, 9.5f, INK, MARGIN, baseline, w.fitOneLine(w.regular, 9.5f,
                    w.drawable(w.regular, line.name()), nameWidth - 12));
            float barLength = Math.max(3, barMax * line.amount().floatValue() / largest.floatValue());
            w.roundedRect(SURFACE, barX, baseline - 1, barMax, 7, 3.5f);
            w.roundedRect(BAR, barX, baseline - 1, barLength, 7, 3.5f);
            String share = line.amount().multiply(BigDecimal.valueOf(100))
                    .divide(total, 0, RoundingMode.HALF_UP).toPlainString() + "%";
            w.textRight(w.regular, 8.5f, MUTED, barX + barMax + 6 + shareWidth, baseline, share);
            w.textRight(w.bold, 9.5f, INK, MARGIN + w.width(), baseline, Rupees.withPaise(line.amount()));
            w.y -= 20;
        }
        if (lines.size() > TOP_CATEGORIES) {
            w.paragraph(w.regular, 8.5f, MUTED, MARGIN, w.width(),
                    "And " + (lines.size() - TOP_CATEGORIES) + " more in the app.");
        }
        w.y -= 18;
    }

    private void transactions(Writer w, Content c) throws IOException {
        w.ensure(90);
        w.caption("TRANSACTIONS", c.rows().size() == 1 ? "1 row" : c.rows().size() + " rows");
        if (c.rows().isEmpty()) {
            w.paragraph(w.regular, 9.5f, MUTED, MARGIN, w.width(), "No transactions on this statement.");
            return;
        }
        float size = 8.5f;
        float dateX = MARGIN + 8;
        float descX = MARGIN + 74;
        float amountRight = MARGIN + w.width() - 8;
        // The amount column is as wide as the widest amount needs (up to 14 digits), at least 84.
        float amountWidth = 84;
        for (Row r : c.rows()) {
            amountWidth = Math.max(amountWidth, w.width(w.bold, size, "-" + Rupees.withPaise(r.amount())) + 10);
        }
        float categoryX = amountRight - amountWidth - 104;
        float descWidth = categoryX - descX - 12;
        float categoryWidth = 104 - 12;
        Runnable columnHeads = () -> {
            try {
                float h = 20;
                w.roundedRect(SURFACE, MARGIN, w.y - h, w.width(), h, 5);
                float baseline = w.y - 13;
                w.tracked(w.bold, 6.8f, MUTED, dateX, baseline, "DATE");
                w.tracked(w.bold, 6.8f, MUTED, descX, baseline, "DESCRIPTION");
                w.tracked(w.bold, 6.8f, MUTED, categoryX, baseline, "CATEGORY");
                w.trackedRight(w.bold, 6.8f, MUTED, amountRight, baseline, "AMOUNT");
                w.y -= h + 3;
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
        };
        columnHeads.run();
        int index = 0;
        for (Row r : c.rows()) {
            List<String> desc = w.wrap(w.regular, size, rowText(w, r), descWidth);
            if (desc.size() > MAX_DESCRIPTION_LINES) {
                // A very long description: the first lines, then the mark, never a silent cut.
                desc = new ArrayList<>(desc.subList(0, MAX_DESCRIPTION_LINES));
                String last = desc.get(MAX_DESCRIPTION_LINES - 1);
                String tail = "\u2026 " + NOT_DRAWN_MARK;
                while (!last.isEmpty() && w.width(w.regular, size, last + tail) > descWidth) {
                    last = last.substring(0, last.offsetByCodePoints(last.length(), -1));
                }
                desc.set(MAX_DESCRIPTION_LINES - 1, last.stripTrailing() + tail);
            }
            List<String> cat = w.wrap(w.regular, size, w.drawable(w.regular, r.category() == null
                    ? "Uncategorized" : r.category()), categoryWidth);
            int lines = Math.max(desc.size(), cat.size());
            float rowHeight = lines * lineHeight(size) + 9;
            if (w.ensure(rowHeight)) {
                columnHeads.run();
                index = 0;
            }
            if (index % 2 == 1) w.fill(STRIPE, MARGIN, w.y - rowHeight, w.width(), rowHeight);
            float top = w.y - 5 - size;
            // A zero row (imports keep them) is neither money in nor out: no sign, no colour.
            boolean zero = r.amount().signum() == 0;
            String amount = (zero ? "" : r.moneyIn() ? "+" : "-") + Rupees.withPaise(r.amount());
            Color amountColor = zero ? MUTED : r.moneyIn() ? MONEY_IN : MONEY_OUT;
            // Drawn line by line, left to right, so copied text reads as the row does.
            for (int i = 0; i < lines; i++) {
                float baseline = top - i * lineHeight(size);
                if (i == 0) w.text(w.regular, size, MUTED, dateX, baseline, r.date() == null ? "" : date(r.date()));
                if (i < desc.size()) w.text(w.regular, size, INK, descX, baseline, desc.get(i));
                if (i < cat.size()) w.text(w.regular, size, MUTED, categoryX, baseline, cat.get(i));
                if (i == 0) w.textRight(w.bold, size, amountColor, amountRight, baseline, amount);
            }
            w.y -= rowHeight;
            w.line(BORDER, MARGIN, w.y, MARGIN + w.width(), w.y, 0.4f);
            index++;
        }
    }

    /** D2: the description; else Fynora's merchant name; else what can be drawn, marked. */
    private static String rowText(Writer w, Row r) {
        String description = blankToNull(r.description());
        String merchant = blankToNull(r.merchant());
        String primary = description != null ? description : merchant;
        if (primary == null) return "";
        if (w.canDraw(w.regular, primary)) return clean(primary);
        if (merchant != null && w.canDraw(w.regular, merchant)) return clean(merchant);
        return w.drawable(w.regular, primary);
    }

    /** The slim header on every page after the first: which statement this is. */
    private static String runningHeader(Content c) {
        String subtitle = c.subtitle() == null || c.subtitle().isBlank() ? "" : " \u00B7 " + c.subtitle();
        return c.title() + subtitle;
    }

    private static void footers(Writer w, LocalDate madeOn) throws IOException {
        int total = w.doc.getNumberOfPages();
        for (int i = 0; i < total; i++) {
            PDPage page = w.doc.getPage(i);
            try (PDPageContentStream cs = new PDPageContentStream(w.doc, page, PDPageContentStream.AppendMode.APPEND, true, true)) {
                cs.setStrokingColor(BORDER);
                cs.setLineWidth(0.6f);
                cs.moveTo(MARGIN, 40);
                cs.lineTo(PAGE_SIZE.getWidth() - MARGIN, 40);
                cs.stroke();
                String line = "Made by Fynora from your statement on " + date(madeOn) + " \u00B7 fynora.net \u00B7 page "
                        + (i + 1) + " of " + total;
                cs.setNonStrokingColor(MUTED);
                cs.beginText();
                cs.setFont(w.regular, 7.5f);
                cs.newLineAtOffset(MARGIN, 27);
                cs.showText(line);
                cs.endText();
            }
        }
    }

    private static void info(PDDocument doc, Content c) {
        PDDocumentInformation info = doc.getDocumentInformation();
        info.setTitle(clean(c.title()) + " - Fynora statement summary");
        info.setAuthor("Fynora");
        info.setCreator("Fynora");
        info.setProducer("Fynora");
        // No creation date: PDFBox takes only java.util.Calendar there (ProductionCodeHygieneTest keeps
        // that type out), and the footer already prints the day it was made.
    }

    // ---- formatting -------------------------------------------------------------------------

    static String date(LocalDate d) {
        return d.getDayOfMonth() + " " + MONTHS[d.getMonthValue() - 1] + " " + d.getYear();
    }

    static String periodText(LocalDate start, LocalDate end) {
        if (start == null || end == null) return NOT_ON_STATEMENT;
        if (start.equals(end)) return date(start);
        return date(start) + " \u2013 " + date(end);
    }

    private static String money(BigDecimal value) {
        return value == null ? NOT_ON_STATEMENT : Rupees.withPaise(value);
    }

    private static float lineHeight(float size) {
        return size * 1.4f;
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s;
    }

    /** Line breaks, tabs and other control characters become spaces; runs of space collapse. */
    static String clean(String s) {
        if (s == null) return "";
        StringBuilder b = new StringBuilder(s.length());
        s.codePoints().forEach(cp -> b.appendCodePoint(Character.isISOControl(cp) || Character.isWhitespace(cp) ? ' ' : cp));
        return b.toString().replaceAll(" +", " ").strip();
    }

    private record Card(String label, String value, Color valueColor) {}

    // ---- page writer --------------------------------------------------------------------------

    /** The current page and how far down it is filled; starts a new page when a block will not fit. */
    private static final class Writer {
        final PDDocument doc;
        final PDFont regular;
        final PDFont bold;
        final PDFont display;
        final PDImageXObject logo;
        final String runningHeader;
        PDPageContentStream cs;
        float y;

        // Per document: the glyph check and each character's width, asked of PDFBox once per
        // character rather than once per word-wrap attempt (wrapping measures every candidate line).
        // A string's width is the sum of its characters' widths: PDFBox applies no kerning here.
        private final Map<PDFont, Map<Integer, Float>> glyphWidths = new HashMap<>();
        private final Map<PDFont, Map<Integer, Boolean>> drawableGlyphs = new HashMap<>();

        Writer(PDDocument doc, PDFont regular, PDFont bold, PDFont display, PDImageXObject logo, String runningHeader) {
            this.doc = doc;
            this.regular = regular;
            this.bold = bold;
            this.display = display;
            this.logo = logo;
            this.runningHeader = runningHeader;
        }

        float width() {
            return PAGE_SIZE.getWidth() - 2 * MARGIN;
        }

        void firstPage() throws IOException {
            addPage();
            y = PAGE_SIZE.getHeight() - MARGIN;
        }

        /** A continuation page: slim running header, then content. */
        void newPage() throws IOException {
            addPage();
            float top = PAGE_SIZE.getHeight() - 34;
            float logoSize = 13;
            float x = MARGIN;
            if (logo != null) {
                cs.drawImage(logo, MARGIN, top - logoSize + 2, logoSize, logoSize);
                x += logoSize + 7;
            }
            String header = fitOneLine(regular, 8, drawable(regular, runningHeader), width() - 140);
            text(regular, 8, MUTED, x, top - 7.5f, header);
            trackedRight(regular, 6.8f, MUTED, MARGIN + width(), top - 7, "STATEMENT SUMMARY");
            line(BORDER, MARGIN, top - 16, MARGIN + width(), top - 16, 0.6f);
            y = top - 32;
        }

        private void addPage() throws IOException {
            if (cs != null) cs.close();
            PDPage page = new PDPage(PAGE_SIZE);
            doc.addPage(page);
            cs = new PDPageContentStream(doc, page);
        }

        /** True when a new page was started to make room. */
        boolean ensure(float height) throws IOException {
            if (y - height >= FOOTER_TOP + 8) return false;
            newPage();
            return true;
        }

        void close() throws IOException {
            if (cs != null) cs.close();
            cs = null;
        }

        /** A section caption in spaced small capitals, with an optional note on the right. */
        void caption(String title, String note) throws IOException {
            ensure(70);
            tracked(bold, 7.5f, GRAPHITE, MARGIN, y - 8, title);
            if (note != null) textRight(regular, 8, MUTED, MARGIN + width(), y - 8, note);
            y -= 14;
            line(BORDER, MARGIN, y, MARGIN + width(), y, 0.6f);
            y -= 10;
        }

        /**
         * Figures in one row, without boxes (Sid, 2026-12-21): each figure in its own column, a thin
         * divider between columns. The section caption above says whose figures they are.
         */
        void figures(Card[] cards) throws IOException {
            float columnWidth = width() / cards.length;
            float height = 46;
            ensure(height + 4);
            for (int i = 0; i < cards.length; i++) {
                float x = MARGIN + i * columnWidth;
                if (i > 0) line(BORDER, x, y - 4, x, y - height + 4, 0.8f);
                float inset = i == 0 ? 0 : 16;
                // Label before value, so copied text and screen readers read "Money in ₹1,000.00".
                text(regular, 8.5f, MUTED, x + inset, y - 16, drawable(regular, cards[i].label()));
                boolean figure = !cards[i].value().equals(NOT_ON_STATEMENT);
                PDFont font = figure ? display : regular;
                float size = figure ? 17 : 11;
                float max = columnWidth - inset - 14;
                while (size > 10 && width(font, size, cards[i].value()) > max) size -= 0.5f;
                text(font, size, figure ? cards[i].valueColor() : MUTED, x + inset, y - 39, cards[i].value());
            }
            y -= height + 8;
        }

        void paragraph(PDFont font, float size, Color color, float x, float width, String text) throws IOException {
            for (String line : wrap(font, size, drawable(font, text), width)) {
                ensure(lineHeight(size));
                text(font, size, color, x, y - size, line);
                y -= lineHeight(size);
            }
        }

        void fill(Color color, float x, float yBottom, float w, float h) throws IOException {
            cs.setNonStrokingColor(color);
            cs.addRect(x, yBottom, w, h);
            cs.fill();
        }

        void line(Color color, float x1, float y1, float x2, float y2, float width) throws IOException {
            cs.setStrokingColor(color);
            cs.setLineWidth(width);
            cs.moveTo(x1, y1);
            cs.lineTo(x2, y2);
            cs.stroke();
        }

        void roundedRect(Color color, float x, float yBottom, float w, float h, float r) throws IOException {
            cs.setNonStrokingColor(color);
            roundedPath(x, yBottom, w, h, r);
            cs.fill();
        }

        void roundedStroke(Color color, float x, float yBottom, float w, float h, float r) throws IOException {
            cs.setStrokingColor(color);
            cs.setLineWidth(0.8f);
            roundedPath(x, yBottom, w, h, r);
            cs.stroke();
        }

        void circleStroke(Color color, float cx, float cy, float r, float width) throws IOException {
            cs.setStrokingColor(color);
            cs.setLineWidth(width);
            roundedPath(cx - r, cy - r, 2 * r, 2 * r, r);
            cs.stroke();
        }

        /** A rectangle with quarter-circle corners, as Bezier curves (PDF has no rounded rectangle). */
        private void roundedPath(float x, float yb, float w, float h, float r) throws IOException {
            r = Math.min(r, Math.min(w, h) / 2);
            float k = 0.5523f * r;
            cs.moveTo(x + r, yb);
            cs.lineTo(x + w - r, yb);
            cs.curveTo(x + w - r + k, yb, x + w, yb + r - k, x + w, yb + r);
            cs.lineTo(x + w, yb + h - r);
            cs.curveTo(x + w, yb + h - r + k, x + w - r + k, yb + h, x + w - r, yb + h);
            cs.lineTo(x + r, yb + h);
            cs.curveTo(x + r - k, yb + h, x, yb + h - r + k, x, yb + h - r);
            cs.lineTo(x, yb + r);
            cs.curveTo(x, yb + r - k, x + r - k, yb, x + r, yb);
            cs.closePath();
        }

        void text(PDFont font, float size, Color color, float x, float baseline, String s) throws IOException {
            if (s.isEmpty()) return;
            cs.setNonStrokingColor(color);
            cs.beginText();
            cs.setFont(font, size);
            cs.newLineAtOffset(x, baseline);
            cs.showText(s);
            cs.endText();
        }

        /**
         * Heading text in Manrope, except the masking dots, drawn in Inter Bold: Manrope's bullet sits
         * wide apart, so "••1234" would read as "• • 1234".
         */
        void displayText(float size, Color color, float x, float baseline, String s) throws IOException {
            int start = 0;
            while (start < s.length()) {
                boolean dot = s.codePointAt(start) == '\u2022';
                int end = start;
                while (end < s.length() && (s.codePointAt(end) == '\u2022') == dot) end += Character.charCount(s.codePointAt(end));
                String run = s.substring(start, end);
                PDFont font = dot ? bold : display;
                text(font, size, color, x, baseline, run);
                x += width(font, size, run);
                start = end;
            }
        }

        void textRight(PDFont font, float size, Color color, float right, float baseline, String s) throws IOException {
            text(font, size, color, right - width(font, size, s), baseline, s);
        }

        void textCentered(PDFont font, float size, Color color, float centre, float baseline, String s) throws IOException {
            text(font, size, color, centre - width(font, size, s) / 2, baseline, s);
        }

        /** Letter-spaced capitals for labels. */
        void tracked(PDFont font, float size, Color color, float x, float baseline, String s) throws IOException {
            cs.setCharacterSpacing(TRACKING);
            text(font, size, color, x, baseline, s);
            cs.setCharacterSpacing(0);
        }

        void trackedRight(PDFont font, float size, Color color, float right, float baseline, String s) throws IOException {
            tracked(font, size, color, right - trackedWidth(font, size, s), baseline, s);
        }

        float trackedWidth(PDFont font, float size, String s) {
            return width(font, size, s) + TRACKING * Math.max(0, s.codePointCount(0, s.length()) - 1);
        }

        float width(PDFont font, float size, String s) {
            Map<Integer, Float> widths = glyphWidths.computeIfAbsent(font, f -> new HashMap<>());
            float total = 0;
            for (int i = 0; i < s.length(); ) {
                int cp = s.codePointAt(i);
                total += widths.computeIfAbsent(cp, c -> glyphWidth(font, c));
                i += Character.charCount(cp);
            }
            return total / 1000f * size;
        }

        private static float glyphWidth(PDFont font, int codePoint) {
            try {
                return font.getStringWidth(new String(Character.toChars(codePoint)));
            } catch (IllegalArgumentException | IOException e) {
                return 0; // not drawable: such characters are removed before drawing (drawable())
            }
        }

        /** One line: the text if it fits, else cut with an ellipsis (used only for short labels). */
        String fitOneLine(PDFont font, float size, String s, float max) {
            if (width(font, size, s) <= max) return s;
            String cut = s;
            while (!cut.isEmpty() && width(font, size, cut + "\u2026") > max) {
                cut = cut.substring(0, cut.offsetByCodePoints(cut.length(), -1));
            }
            return cut.stripTrailing() + "\u2026";
        }

        boolean canDraw(PDFont font, String s) {
            String cleaned = clean(s);
            return cleaned.codePoints().allMatch(cp -> canDraw(font, cp));
        }

        boolean canDraw(PDFont font, int codePoint) {
            return drawableGlyphs.computeIfAbsent(font, f -> new HashMap<>())
                    .computeIfAbsent(codePoint, c -> hasGlyph(font, c));
        }

        private static boolean hasGlyph(PDFont font, int codePoint) {
            try {
                font.encode(new String(Character.toChars(codePoint)));
                return true;
            } catch (IllegalArgumentException | IOException e) {
                return false;
            }
        }

        /** The text with every character the font cannot draw left out, marked when any was. */
        String drawable(PDFont font, String s) {
            String cleaned = clean(s);
            StringBuilder b = new StringBuilder(cleaned.length());
            boolean dropped = false;
            for (int cp : cleaned.codePoints().toArray()) {
                if (canDraw(font, cp)) b.appendCodePoint(cp);
                else dropped = true;
            }
            String kept = b.toString().replaceAll(" +", " ").strip();
            if (!dropped) return kept;
            return kept.isEmpty() ? NOT_DRAWN_MARK : kept + " " + NOT_DRAWN_MARK;
        }

        /** Word wrap to {@code width}; a word longer than a line is broken where it must be. */
        List<String> wrap(PDFont font, float size, String text, float width) {
            List<String> lines = new ArrayList<>();
            StringBuilder line = new StringBuilder();
            for (String word : text.split(" ")) {
                if (word.isEmpty()) continue;
                String candidate = line.isEmpty() ? word : line + " " + word;
                if (width(font, size, candidate) <= width) {
                    line.setLength(0);
                    line.append(candidate);
                    continue;
                }
                if (!line.isEmpty()) {
                    lines.add(line.toString());
                    line.setLength(0);
                }
                String rest = word;
                while (width(font, size, rest) > width) {
                    int cut = rest.offsetByCodePoints(0, 1);
                    while (cut < rest.length()) {
                        int next = rest.offsetByCodePoints(cut, 1);
                        if (width(font, size, rest.substring(0, next)) > width) break;
                        cut = next;
                    }
                    lines.add(rest.substring(0, cut));
                    rest = rest.substring(cut);
                }
                line.append(rest);
            }
            if (!line.isEmpty()) lines.add(line.toString());
            if (lines.isEmpty()) lines.add("");
            return lines;
        }
    }
}
