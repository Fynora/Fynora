package com.finora.service;

/**
 * The two dark cards, and the only decoration in any email: one for the welcome, one for a Plus gift.
 * Both are happy moments. Security emails stay plain ({@link EmailLayout}).
 *
 * <p>Text and coloured table cells, no pictures, so they show when a mail app blocks images.
 */
final class EmailCards {

    private EmailCards() {}

    private static final String SOFT = "#C6CCD5";

    /** What one statement gives you, in the web app's own sentence (moneyFlow.ts). The amounts are made
     *  up and the card says "Example": nobody should think we already have their data. They add up. */
    static EmailBody exampleMonth(EmailBody body) {
        String html = open() + """
                <table role="presentation" width="100%%" cellpadding="0" cellspacing="0"><tr>
                <td style="font-size:14px;line-height:1.5;color:#B9C0CB;">Your month, from one statement</td>
                <td align="right" style="padding-left:12px;"><span style="display:inline-block;border:1px solid #4A5260;\
                border-radius:20px;padding:2px 10px;font-size:13px;line-height:18px;color:%s;">Example</span></td>
                </tr></table>
                <p style="margin:20px 0;font-size:23px;line-height:1.3;font-weight:600;letter-spacing:-0.02em;color:#FFFFFF;">\
                You kept <span style="color:%s;">₹18,400</span> of the ₹62,000 that came in.</p>
                <table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="margin:0 0 12px 0;"><tr>
                %s%s%s%s</tr></table>
                <table role="presentation" width="100%%" cellpadding="0" cellspacing="0">
                %s%s%s%s</table>
                """.formatted(SOFT, EmailLayout.MINT,
                bar(31, "#A3ABB8", true), bar(15, "#7B8494", true), bar(22, "#5A6372", true), bar(29, EmailLayout.MINT, false),
                row("Rent", "₹20,000", "#A3ABB8", false), row("Groceries", "₹9,600", "#7B8494", false),
                row("Everything else", "₹14,000", "#5A6372", false), row("Kept", "₹18,400", EmailLayout.MINT, true))
                + CLOSE;
        return body.raw(html, """
                An example month, from one statement:
                You kept ₹18,400 of the ₹62,000 that came in.
                - Rent: ₹20,000
                - Groceries: ₹9,600
                - Everything else: ₹14,000
                - Kept: ₹18,400""");
    }

    /** @param endDate as shown, e.g. "2 April 2027" */
    static EmailBody plusUntil(EmailBody body, String endDate) {
        String html = open() + """
                <table role="presentation" width="100%%" cellpadding="0" cellspacing="0"><tr>
                <td style="font-size:17px;line-height:1.5;font-weight:600;letter-spacing:-0.01em;color:#FFFFFF;">Fynora Plus</td>
                <td align="right"><span style="display:inline-block;background:%s;border-radius:20px;padding:4px 11px;\
                font-size:13px;line-height:18px;font-weight:600;color:#153D2A;">On now</span></td>
                </tr></table>
                <p style="margin:36px 0 0 0;font-size:14px;line-height:1.5;color:#B9C0CB;">Yours until</p>
                <p style="margin:0;font-size:28px;line-height:1.2;font-weight:600;letter-spacing:-0.02em;color:#FFFFFF;">%s</p>
                """.formatted(EmailLayout.MINT, EmailBody.esc(endDate)) + CLOSE;
        return body.raw(html, "Fynora Plus is on now. Yours until " + endDate + ".");
    }

    private static String open() {
        return """
                <table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="margin:4px 0 24px 0;">
                <tr><td class="f-dark" bgcolor="%s" style="background:%s;border-radius:14px;padding:22px;">
                """.formatted(EmailLayout.GRAPHITE, EmailLayout.GRAPHITE);
    }

    private static final String CLOSE = "</td></tr></table>\n";

    private static String bar(int percent, String colour, boolean gapAfter) {
        return "<td width=\"" + percent + "%\" bgcolor=\"" + colour + "\" style=\"height:12px;font-size:0;line-height:0;"
                + "background:" + colour + ";border-radius:4px;\">&nbsp;</td>"
                + (gapAfter ? "<td width=\"3\" style=\"width:3px;font-size:0;line-height:0;\">&nbsp;</td>\n" : "\n");
    }

    private static String row(String name, String amount, String colour, boolean strong) {
        String ink = strong ? "#FFFFFF" : SOFT;
        return """
                <tr><td width="20" style="width:20px;padding:5px 0;"><div style="width:10px;height:10px;border-radius:3px;\
                background:%s;font-size:0;line-height:0;">&nbsp;</div></td>
                <td style="padding:5px 0;font-size:15px;line-height:1.5;color:%s;">%s</td>
                <td align="right" style="padding:5px 0;font-size:15px;line-height:1.5;font-weight:%s;color:%s;">%s</td></tr>
                """.formatted(colour, ink, name, strong ? "600" : "500", ink, amount);
    }
}
