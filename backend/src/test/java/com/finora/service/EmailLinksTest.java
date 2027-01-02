package com.finora.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;

/**
 * Every page an email links to exists on the website. The gift email's button went to
 * {@code /app/dashboard}, which has no route, so a customer opening their gift saw "page not found".
 */
class EmailLinksTest {

    private static final List<String> BUILDERS = List.of(
            "service/ResendEmailProvider.java", "service/EmailLayout.java", "service/AuthService.java",
            "service/EmailChangeService.java", "notification/provider/EmailNotificationProvider.java",
            "people/PeopleMonthlyEmail.java", "imports/StuckCustomerResendService.java");

    /** The admin portal's own pages; an email to an admin account links there instead. */
    private static final Set<String> ADMIN_PAGES = Set.of("/settings", "/forgot-password");

    private static final Pattern PATH = Pattern.compile(
            "\"(/(?:app|auth|banks|settings|forgot-password|reset-password|verify-email|email-change-verify)(?:[/?][^\"]*)?)\"");

    @Test
    void everyLinkedPageExists() throws IOException {
        Set<String> web = routes("../frontend/src/App.tsx");
        Set<String> admin = routes("../admin-portal/src/App.tsx");
        Set<String> linked = new TreeSet<>();
        for (String file : BUILDERS) {
            Matcher m = PATH.matcher(Files.readString(Path.of("src/main/java/com/finora", file)));
            while (m.find()) linked.add(m.group(1).replaceFirst("\\?.*", ""));
        }

        // Guards the reading itself: a pattern that matched nothing would pass everything.
        assertThat(linked).contains("/app", "/app/billing", "/app/imports/", "/app/settings", "/reset-password");
        assertThat(linked).allSatisfy(path -> assertThat(exists(web, path) || ADMIN_PAGES.contains(path) && exists(admin, path))
                .as("a page for %s", path).isTrue());
        assertThat(admin).containsAll(ADMIN_PAGES);
    }

    /** A path ending in a slash has an id added to it. */
    private static boolean exists(Set<String> routes, String path) {
        return path.endsWith("/") ? routes.stream().anyMatch(r -> r.startsWith(path + ":")) : routes.contains(path);
    }

    private static Set<String> routes(String file) throws IOException {
        return Pattern.compile("<Route\\s+path=\"([^\"]+)\"").matcher(Files.readString(Path.of(file))).results()
                .map(r -> r.group(1)).collect(Collectors.toSet());
    }
}
