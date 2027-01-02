package com.finora.service;

import java.util.List;
import org.springframework.web.util.HtmlUtils;

/**
 * The content of one email, built block by block: paragraphs, a list of facts, a button. Goes inside
 * {@link EmailLayout}'s frame.
 *
 * <p>Two rules this class exists to keep. Every value is HTML-escaped here, so a caller passes plain
 * text and a name, a bank or a device label can never become markup. And each block is written twice,
 * as HTML and as plain text, so the text part a screen reader or a text-only mail app shows says the
 * same as the picture ({@link EmailLayout#render}).
 *
 * <p>Styles are inline on every element: several mail clients drop a {@code <style>} block.
 */
public final class EmailBody {

    private static final String P = "margin:0 0 20px 0;font-size:16px;line-height:1.6;color:" + EmailLayout.INK + ";";
    private static final String SMALL =
            "margin:0 0 20px 0;font-size:14px;line-height:1.55;color:" + EmailLayout.MUTED + ";";
    private static final String H2 = "margin:0 0 4px 0;font-size:17px;line-height:1.4;font-weight:600;"
            + "letter-spacing:-0.01em;color:" + EmailLayout.INK + ";";

    private final StringBuilder html = new StringBuilder();
    private final StringBuilder text = new StringBuilder();

    /** Escaped for HTML, with a line break kept as one; null shows as nothing. */
    static String esc(String value) {
        return value == null ? "" : HtmlUtils.htmlEscape(value).replace("\r\n", "\n").replace("\n", "<br>");
    }

    /** A paragraph. */
    public EmailBody p(String line) {
        html.append("<p style=\"").append(P).append("\">").append(esc(line)).append("</p>\n");
        return text(line);
    }

    /** Operator-written text: a blank line starts a new paragraph. */
    public EmailBody paragraphs(String body) {
        for (String part : (body == null ? "" : body).replace("\r\n", "\n").split("\n{2,}")) {
            if (!part.isBlank()) p(part.strip());
        }
        return this;
    }

    /** A paragraph with one link in it. */
    public EmailBody pWithLink(String before, String label, String url, String after) {
        html.append("<p style=\"").append(P).append("\">").append(esc(before)).append(link(label, url))
                .append(esc(after)).append("</p>\n");
        return text(before + label + " (" + url + ")" + after);
    }

    /** A quieter paragraph, for what most readers can skip. */
    public EmailBody small(String line) {
        html.append("<p style=\"").append(SMALL).append("\">").append(esc(line)).append("</p>\n");
        return text(line);
    }

    /** A short heading with its paragraph under it. */
    public EmailBody section(String title, String line) {
        heading(title);
        return p(line);
    }

    public EmailBody heading(String title) {
        html.append("<h2 style=\"").append(H2).append("\">").append(esc(title)).append("</h2>\n");
        text.append(title).append("\n");
        return this;
    }

    public EmailBody bullets(List<String> items) {
        return list("ul", items);
    }

    /** A numbered list. */
    public EmailBody steps(List<String> items) {
        return list("ol", items);
    }

    private EmailBody list(String tag, List<String> items) {
        html.append("<").append(tag).append(" style=\"margin:0 0 20px 0;padding:0 0 0 22px;font-size:16px;"
                + "line-height:1.6;color:" + EmailLayout.INK + ";\">\n");
        int n = 1;
        for (String item : items) {
            html.append("<li style=\"margin:0;padding:3px 0;\">").append(esc(item)).append("</li>\n");
            text.append(tag.equals("ol") ? (n++) + ". " : "- ").append(item).append("\n");
        }
        html.append("</").append(tag).append(">\n");
        text.append("\n");
        return this;
    }

    /** Someone's own words, set apart. */
    public EmailBody quote(String title, String words) {
        heading(title);
        html.append("<blockquote style=\"margin:6px 0 20px 0;padding:0 0 0 14px;border-left:3px solid ")
                .append(EmailLayout.LINE).append(";font-size:16px;line-height:1.6;color:").append(EmailLayout.INK)
                .append(";\">").append(esc(words)).append("</blockquote>\n");
        return text(words);
    }

    /** A sign-in code, large. One run of characters, so a double tap selects all of it. */
    public EmailBody code(String code) {
        html.append("""
                <table role="presentation" width="100%%" cellpadding="0" cellspacing="0" \
                style="margin:4px 0 24px 0;border:1px solid %s;border-radius:12px;border-collapse:separate;">
                <tr><td align="center" style="padding:24px 8px;font-size:38px;line-height:1.2;font-weight:600;\
                letter-spacing:0.2em;color:%s;">%s</td></tr></table>
                """.formatted(EmailLayout.LINE, EmailLayout.INK, esc(code)));
        return text(code);
    }

    /** The one thing to do. {@code null} url adds nothing. */
    public EmailBody button(String label, String url) {
        if (url == null) return this;
        html.append("""
                <table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 24px 0;">
                <tr><td bgcolor="%s" style="border-radius:9px;background:%s;mso-padding-alt:13px 22px;">\
                <a href="%s" style="display:inline-block;padding:13px 22px;font-size:15px;line-height:20px;\
                font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:9px;">%s</a></td></tr></table>
                """.formatted(EmailLayout.GRAPHITE, EmailLayout.GRAPHITE, HtmlUtils.htmlEscape(url), esc(label)));
        return text(label + ": " + url);
    }

    public EmailBody facts(Facts facts) {
        if (facts.html.isEmpty()) return this;
        html.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" "
                        + "style=\"margin:4px 0 24px 0;border:1px solid " + EmailLayout.LINE
                        + ";border-radius:12px;border-collapse:separate;\">\n")
                .append(facts.html).append("</table>\n");
        text.append(facts.text).append("\n");
        return this;
    }

    /** One line of an amounts list: a name with a quieter note under it, and the amount on the right. */
    public record Row(String name, String note, String amount) {}

    public EmailBody rows(List<Row> rows) {
        if (rows.isEmpty()) return this;
        html.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" "
                + "style=\"margin:4px 0 24px 0;\">\n");
        for (Row row : rows) {
            boolean noted = row.note() != null && !row.note().isBlank();
            String cell = "border-top:1px solid " + EmailLayout.LINE + ";padding:10px 0;font-size:15px;line-height:1.5;color:"
                    + EmailLayout.INK + ";";
            html.append("<tr><td valign=\"top\" style=\"").append(cell).append("word-break:break-word;\">").append(esc(row.name()));
            if (noted) {
                html.append("<br><span style=\"font-size:14px;color:" + EmailLayout.MUTED + ";\">").append(esc(row.note()))
                        .append("</span>");
            }
            html.append("</td><td align=\"right\" valign=\"top\" style=\"").append(cell)
                    .append("padding-left:12px;font-weight:500;white-space:nowrap;\">").append(esc(row.amount())).append("</td></tr>\n");
            text.append("- ").append(row.name()).append(": ").append(row.amount())
                    .append(noted ? " (" + row.note() + ")" : "").append("\n");
        }
        html.append("</table>\n");
        text.append("\n");
        return this;
    }

    /** HTML the caller built and escaped, with the plain words that say the same. */
    EmailBody raw(String trustedHtml, String words) {
        html.append(trustedHtml);
        return text(words);
    }

    private EmailBody text(String line) {
        text.append(line == null ? "" : line.strip()).append("\n\n");
        return this;
    }

    private static String link(String label, String url) {
        return "<a href=\"" + HtmlUtils.htmlEscape(url) + "\" style=\"color:" + EmailLayout.INK + ";\">" + esc(label) + "</a>";
    }

    String html() {
        return html.toString();
    }

    String plainText() {
        return text.toString().strip();
    }

    /** Labelled values, one a row. A value that is missing adds no row: never a placeholder, which
     *  would read as a fact about the request. */
    public static final class Facts {
        private final StringBuilder html = new StringBuilder();
        private final StringBuilder text = new StringBuilder();

        public Facts add(String label, String value) {
            return add(label, value, null);
        }

        /** @param note a quieter line under the value */
        public Facts add(String label, String value, String note) {
            if (value == null || value.isBlank()) return this;
            String line = html.isEmpty() ? "" : "border-top:1px solid " + EmailLayout.LINE + ";";
            html.append("<tr><td width=\"92\" valign=\"top\" style=\"" + line + "width:92px;padding:12px 8px 12px 18px;"
                            + "font-size:15px;line-height:1.5;color:" + EmailLayout.MUTED + ";\">").append(esc(label))
                    .append("</td><td valign=\"top\" style=\"" + line + "padding:12px 18px 12px 8px;font-size:15px;"
                            + "line-height:1.5;font-weight:500;color:" + EmailLayout.INK
                            + ";word-break:break-word;\">").append(esc(value.strip()));
            if (note != null) {
                html.append("<br><span style=\"font-weight:400;font-size:14px;color:" + EmailLayout.MUTED + ";\">")
                        .append(esc(note)).append("</span>");
            }
            html.append("</td></tr>\n");
            text.append(label).append(": ").append(value.strip()).append(note == null ? "" : " (" + note + ")").append("\n");
            return this;
        }
    }
}
