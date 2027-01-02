package com.finora.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;

/** The frame every email goes out in, and the blocks its content is built from. */
class EmailLayoutTest {

    private static final String SUPPORT = "help@example.test";
    private static final String BASE = "https://app.example.test";
    private static final String MANAGE = BASE + EmailLayout.NOTIFICATION_SETTINGS_PATH;

    private static EmailLayout.Rendered render(EmailLayout.Kind kind, EmailLayout.Footer footer, String manageUrl, EmailBody body) {
        return EmailLayout.render(new EmailLayout.Frame(kind, "A preview", footer, BASE, SUPPORT, manageUrl), "A heading", body);
    }

    private static EmailLayout.Rendered render(EmailBody body) {
        return render(EmailLayout.Kind.ACCOUNT, EmailLayout.Footer.SUPPORT_LINK, null, body);
    }

    @Test
    void theFrame_carriesTheNameTheKindTheHeadingAndTheLegalLine() {
        EmailLayout.Rendered r = render(EmailLayout.Kind.STATEMENTS, EmailLayout.Footer.NONE, null, new EmailBody().p("Body."));

        assertThat(r.html()).startsWith("<!DOCTYPE html>").contains(">Fynora<", ">Statements<", "A heading", "Body.",
                "Fynora Technovation LLP", String.valueOf(java.time.Year.now().getValue()));
        assertThat(r.text()).startsWith("A heading\n\nBody.").contains("Fynora Technovation LLP");
    }

    @Test
    void theLogo_isServedFromTheWebsite_andTheFileIsThere() {
        assertThat(render(new EmailBody()).html()).contains("src=\"" + BASE + "/email/logo.png\"");
        assertThat(Path.of("../frontend/public" + EmailLayout.LOGO_PATH)).exists();
    }

    @Test
    void thePreview_isHidden_escaped_andLeftOutWhenThereIsNone() {
        assertThat(EmailLayout.page(new EmailLayout.Frame(EmailLayout.Kind.ACCOUNT, "<b>x</b>", EmailLayout.Footer.NONE,
                BASE, SUPPORT, null), "H", "")).contains("display:none").contains("&lt;b&gt;x&lt;/b&gt;").doesNotContain("<b>x</b>");
        assertThat(EmailLayout.page(new EmailLayout.Frame(EmailLayout.Kind.ACCOUNT, null, EmailLayout.Footer.NONE,
                BASE, SUPPORT, null), "H", "")).doesNotContain("display:none");
    }

    @Test
    void theFooter_saysHowToReachAPerson() {
        EmailLayout.Rendered reply = render(EmailLayout.Kind.ACCOUNT, EmailLayout.Footer.SUPPORT_REPLY, null, new EmailBody());
        assertThat(reply.html()).contains("Reply to this email").doesNotContain(SUPPORT);
        assertThat(reply.text()).contains("Reply to this email");

        EmailLayout.Rendered link = render(EmailLayout.Kind.ACCOUNT, EmailLayout.Footer.SUPPORT_LINK, null, new EmailBody());
        assertThat(link.html()).contains("mailto:" + SUPPORT).doesNotContain("Reply to this email");
        assertThat(link.text()).contains(SUPPORT);

        EmailLayout.Rendered none = render(EmailLayout.Kind.ACCOUNT, EmailLayout.Footer.NONE, null, new EmailBody());
        assertThat(none.html()).doesNotContain("Reply to this email").doesNotContain("mailto:");
    }

    @Test
    void theOptOut_showsOnlyWhereThereIsOne() {
        EmailLayout.Rendered with = render(EmailLayout.Kind.STATEMENTS, EmailLayout.Footer.SUPPORT_LINK, MANAGE, new EmailBody());
        assertThat(with.html()).contains("Turn them off in your <a href=\"" + MANAGE + "\"");
        assertThat(with.text()).contains(MANAGE);
        assertThat(render(new EmailBody()).html()).doesNotContain("notification settings");
    }

    @Test
    void aSecurityEmail_saysItCannotBeSwitchedOff_andNeverOffersTo() {
        EmailLayout.Rendered r = render(EmailLayout.Kind.SECURITY, EmailLayout.Footer.SUPPORT_LINK, null, new EmailBody());
        assertThat(r.html()).contains("can't be switched off");
        assertThat(r.text()).contains("can't be switched off");

        assertThatThrownBy(() -> new EmailLayout.Frame(EmailLayout.Kind.SECURITY, null, EmailLayout.Footer.NONE, BASE, SUPPORT, MANAGE))
                .isInstanceOf(IllegalArgumentException.class);
    }

    /** Every block takes plain text. Whatever a caller passes, none of it may become markup. */
    @Test
    void everyBlock_escapesWhatItIsGiven() {
        String bad = "<script>x</script>\"><img src=x>";
        EmailBody body = new EmailBody().p(bad).paragraphs(bad).pWithLink(bad, bad, bad, bad).small(bad).section(bad, bad)
                .bullets(List.of(bad)).steps(List.of(bad)).quote(bad, bad).code(bad).button(bad, bad)
                .facts(new EmailBody.Facts().add(bad, bad, bad)).rows(List.of(new EmailBody.Row(bad, bad, bad)));
        EmailCards.plusUntil(body, bad);
        String html = EmailLayout.render(new EmailLayout.Frame(EmailLayout.Kind.ACCOUNT, bad, EmailLayout.Footer.SUPPORT_LINK,
                BASE, bad, bad), bad, body).html();

        assertThat(html).doesNotContain("<script>").doesNotContain("<img src=x>").contains("&lt;script&gt;");
    }

    @Test
    void facts_withNothingKnown_addNoRowAndNoEmptyBox() {
        String empty = render(new EmailBody()).html();
        assertThat(render(new EmailBody().facts(new EmailBody.Facts().add("Device", null).add("Browser", " "))).html()).isEqualTo(empty);

        EmailLayout.Rendered one = render(new EmailBody().facts(new EmailBody.Facts().add("Device", null).add("When", "Now")));
        assertThat(one.text()).contains("When: Now").doesNotContain("Device");
    }

    @Test
    void aButtonWithNowhereToGo_isLeftOut() {
        assertThat(render(new EmailBody().button("Open", null)).html()).isEqualTo(render(new EmailBody()).html());
    }

    /** A long link in a support reply would otherwise push the whole email wider than a phone's screen. */
    @Test
    void aVeryLongWord_wraps() {
        assertThat(render(new EmailBody().p("x")).html()).containsPattern("class=\"f-main\" style=\"[^\"]*word-break:break-word;");
    }

    @Test
    void writtenText_keepsItsParagraphsAndLineBreaks() {
        EmailLayout.Rendered r = render(new EmailBody().paragraphs("One\nTwo\r\n\r\nThree"));

        assertThat(r.html()).contains("One<br>Two</p>").contains(">Three</p>");
        assertThat(r.text()).contains("One\nTwo").contains("\n\nThree");
    }

    /** The amounts on the welcome card are an example, and an example that does not add up looks broken. */
    @Test
    void theExampleMonth_addsUp() {
        String text = EmailCards.exampleMonth(new EmailBody()).plainText();

        assertThat(text).contains("Rent: ₹20,000", "Groceries: ₹9,600", "Everything else: ₹14,000", "Kept: ₹18,400", "₹62,000");
        assertThat(20_000 + 9_600 + 14_000 + 18_400).isEqualTo(62_000);
    }

    @Test
    void aStaffAlert_keepsTheHtmlItIsGiven_andEscapesItsHeading() {
        String html = EmailLayout.staffAlert("<b>H</b>", "<p>Trusted <strong>x</strong></p>", BASE);

        assertThat(html).contains("<p>Trusted <strong>x</strong></p>", "&lt;b&gt;H&lt;/b&gt;", ">Admin alert<").doesNotContain("<b>H</b>");
    }
}
