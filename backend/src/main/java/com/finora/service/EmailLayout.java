package com.finora.service;

import java.time.Year;
import org.springframework.web.util.HtmlUtils;

/**
 * The one frame every email Fynora sends is drawn in, so a customer recognises a Fynora email
 * whichever part of the system sent it. The content goes in as an {@link EmailBody}.
 *
 * <p>The look (approved by Sid, 2027-01-02): white card on a light grey page, the logo and name on
 * the left, what kind of email it is on the right, generous space, and very little colour. Most of
 * these are security emails, and a calm page reads as more trustworthy than a decorated one. Only the
 * welcome and the Plus gift carry a dark card ({@link EmailCards}).
 *
 * <p>Tables, with every style inline: the layout that holds up in Outlook's Word engine and in Gmail,
 * which drops {@code <style>} for some accounts. The inline sizes are the phone ones, and the
 * {@code <style>} block only adds room on a wider screen, so a client that ignores it still shows a
 * tidy page. No web fonts. Outlook on Windows ignores max-width and a link's padding, so it gets its
 * own fixed-width table and font here, and its own button padding in {@link EmailBody#button}.
 *
 * <p>The logo is the one picture. It carries no words: the name beside it is text, so an email with
 * pictures blocked still says who it is from.
 */
public final class EmailLayout {

    private EmailLayout() {}

    static final String GRAPHITE = "#1F232B";
    static final String INK = "#1B1E24";
    static final String MUTED = "#5B626D";
    static final String LINE = "#E4E7EB";
    static final String MINT = "#CDEBDC";
    private static final String PAGE = "#F4F6F8";
    private static final String FONT_STACK =
            "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

    /** Verified against Terms.tsx/Privacy.tsx/Contact.tsx and the billing invoice config
     *  (BILLING_INVOICE_ENTITY_NAME) before use -- not invented. */
    private static final String LEGAL_ENTITY = "Fynora Technovation LLP";

    /** In the web app's static files (frontend/public/email/). */
    static final String LOGO_PATH = "/email/logo.png";

    /** What kind of email this is, named at the top right. */
    public enum Kind {
        SECURITY("Security"), ACCOUNT("Your account"), WELCOME("Welcome"), GIFT("A gift"), BILLING("Billing"),
        STATEMENTS("Statements"), PEOPLE("People"), REWARDS("Refer and earn"), SUPPORT("Support"), STAFF("Admin alert");

        final String label;

        Kind(String label) { this.label = label; }
    }

    /**
     * How a reader reaches a person.
     * <ul>
     *   <li>{@code SUPPORT_REPLY}: sent from {@code support@}; a reply reaches a person.</li>
     *   <li>{@code SUPPORT_LINK}: sent from {@code noreply@}; the support address is given instead.</li>
     *   <li>{@code NONE}: the body already says, or the reader is staff.</li>
     * </ul>
     */
    public enum Footer { SUPPORT_REPLY, SUPPORT_LINK, NONE }

    /** Web path of the settings tab where FINANCIAL emails are switched off (Settings.tsx reads ?tab=); appended to
     *  {@code EmailProperties.resolveBaseUrl} for an email's opt-out line. */
    public static final String NOTIFICATION_SETTINGS_PATH = "/app/settings?tab=notifications";

    /**
     * Everything around the content.
     *
     * @param preview   the line an inbox shows after the subject; null for none
     * @param baseUrl   the customer website, where the logo is served from
     * @param supportAddress the configured support address, so a deployment that overrides it does
     *                  not tell customers the old one
     * @param manageUrl where the reader switches this kind of email off, or null for one that cannot
     *                  be switched off. A security email must never carry it.
     */
    public record Frame(Kind kind, String preview, Footer footer, String baseUrl, String supportAddress, String manageUrl) {
        public Frame {
            if (kind == Kind.SECURITY && manageUrl != null) {
                throw new IllegalArgumentException("A security email cannot offer an opt-out that does not exist");
            }
        }
    }

    /** The finished email: the page, and the same words as plain text. */
    public record Rendered(String html, String text) {}

    public static Rendered render(Frame frame, String heading, EmailBody body) {
        return new Rendered(page(frame, heading, body.html()),
                heading + "\n\n" + body.plainText() + "\n\n--\n" + footerText(frame));
    }

    /**
     * An email to our own staff: the same frame around HTML the alert service wrote and escaped.
     *
     * @param trustedHtml never escaped here
     */
    public static String staffAlert(String heading, String trustedHtml, String baseUrl) {
        return page(new Frame(Kind.STAFF, null, Footer.NONE, baseUrl, "", null), heading, trustedHtml);
    }

    /** @param trustedHtml never escaped here; the heading is */
    static String page(Frame f, String heading, String trustedHtml) {
        String title = HtmlUtils.htmlEscape(heading);
        return """
                <!DOCTYPE html>
                <html lang="en">
                <head>
                <meta charset="utf-8">
                <meta name="viewport" content="width=device-width">
                <meta name="color-scheme" content="light">
                <meta name="supported-color-schemes" content="light">
                <title>%s</title>
                <style>
                .f-main a { color:#1B1E24; }
                @media (min-width:600px) {
                .f-page { padding:40px 20px !important; }
                .f-card { border:1px solid %s !important; border-radius:16px !important; }
                .f-top { padding:32px 48px 0 48px !important; }
                .f-main { padding:44px 48px 28px 48px !important; }
                .f-foot { padding:24px 48px 0 48px !important; }
                .f-h1 { font-size:30px !important; }
                .f-dark { padding:28px !important; }
                }
                </style>
                <!--[if mso]><style>body,table,td,p,a,span,li,h1,h2{font-family:'Segoe UI',Arial,sans-serif !important;}</style><![endif]-->
                </head>
                <body style="margin:0;padding:0;background:%s;">
                %s<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" bgcolor="%s" \
                style="background:%s;font-family:%s;">
                <tr><td class="f-page" align="center" style="padding:0 0 32px 0;">
                <!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
                <table role="presentation" width="560" cellpadding="0" cellspacing="0" \
                style="width:100%%;max-width:560px;text-align:left;">
                <tr><td class="f-card" bgcolor="#FFFFFF" style="background:#FFFFFF;border-bottom:1px solid %s;">
                <table role="presentation" width="100%%" cellpadding="0" cellspacing="0">
                <tr><td class="f-top" style="padding:24px 24px 0 24px;">
                <table role="presentation" width="100%%" cellpadding="0" cellspacing="0"><tr>
                <td width="38" style="width:38px;"><img src="%s" width="28" height="28" alt="" \
                style="display:block;border:0;width:28px;height:28px;"></td>
                <td style="font-size:17px;line-height:28px;font-weight:600;letter-spacing:-0.01em;color:%s;">Fynora</td>
                <td align="right" style="font-size:14px;line-height:28px;color:%s;">%s</td>
                </tr></table>
                </td></tr>
                <tr><td class="f-main" style="padding:36px 24px 16px 24px;font-size:16px;line-height:1.6;word-break:break-word;color:%s;">
                <h1 class="f-h1" style="margin:0 0 16px 0;font-size:26px;line-height:1.2;letter-spacing:-0.022em;\
                font-weight:600;color:%s;">%s</h1>
                %s</td></tr>
                </table>
                </td></tr>
                <tr><td class="f-foot" style="padding:24px 24px 0 24px;">
                %s</td></tr>
                </table>
                <!--[if mso]></td></tr></table><![endif]-->
                </td></tr>
                </table>
                </body>
                </html>
                """.formatted(title, LINE, PAGE, previewHtml(f.preview()), PAGE, PAGE, FONT_STACK, LINE,
                HtmlUtils.htmlEscape(f.baseUrl() + LOGO_PATH), INK, MUTED, f.kind().label, INK, INK, title,
                trustedHtml, footerHtml(f));
    }

    /** Read by the inbox list and shown nowhere else. The filler after it stops the inbox from
     *  filling the rest of the line with the top of the page. */
    private static String previewHtml(String preview) {
        if (preview == null || preview.isBlank()) return "";
        return "<div style=\"display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:"
                + PAGE + ";\">" + HtmlUtils.htmlEscape(preview) + "&#847;&zwnj;&nbsp;".repeat(60) + "</div>\n";
    }

    private static final String SECURITY_LINE = "This is a security email, so it can't be switched off.";

    private static String footerHtml(Frame f) {
        String address = HtmlUtils.htmlEscape(f.supportAddress() == null ? "" : f.supportAddress());
        StringBuilder out = new StringBuilder();
        switch (f.footer()) {
            case SUPPORT_REPLY -> footerLine(out, "Questions? Reply to this email.");
            case SUPPORT_LINK -> footerLine(out, "Need help? Email <a href=\"mailto:" + address + "\" style=\"color:"
                    + INK + ";\">" + address + "</a>.");
            case NONE -> { }
        }
        if (f.kind() == Kind.SECURITY) footerLine(out, SECURITY_LINE);
        if (f.manageUrl() != null) {
            footerLine(out, "Don't want emails like this? Turn them off in your <a href=\""
                    + HtmlUtils.htmlEscape(f.manageUrl()) + "\" style=\"color:" + INK + ";\">notification settings</a>.");
        }
        out.append("<p style=\"margin:8px 0 0 0;font-size:13px;line-height:1.55;color:").append(MUTED).append(";\">&copy; ")
                .append(Year.now().getValue()).append(" ").append(LEGAL_ENTITY).append("</p>\n");
        return out.toString();
    }

    private static void footerLine(StringBuilder out, String trustedHtml) {
        out.append("<p style=\"margin:0 0 4px 0;font-size:14px;line-height:1.55;color:").append(MUTED).append(";\">")
                .append(trustedHtml).append("</p>\n");
    }

    private static String footerText(Frame f) {
        StringBuilder out = new StringBuilder();
        switch (f.footer()) {
            case SUPPORT_REPLY -> out.append("Questions? Reply to this email.\n");
            case SUPPORT_LINK -> out.append("Need help? Email ").append(f.supportAddress()).append(".\n");
            case NONE -> { }
        }
        if (f.kind() == Kind.SECURITY) out.append(SECURITY_LINE).append("\n");
        if (f.manageUrl() != null) {
            out.append("Don't want emails like this? Turn them off in your notification settings: ")
                    .append(f.manageUrl()).append("\n");
        }
        return out.append("© ").append(Year.now().getValue()).append(" ").append(LEGAL_ENTITY).toString();
    }
}
