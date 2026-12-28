package com.finora.util;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

class CategoryPaletteTest {

    /** A default category whose icon or colour is outside the palette would be refused the first
     *  time its owner edited it, and render as the fallback icon on both clients. */
    @Test
    void everyDefaultCategoryDrawsFromThePalette() {
        Map<String, String[]> defaults = DefaultCategories.iconAndColor();

        assertThat(defaults).containsKey("Personal Care");
        defaults.forEach((name, iconAndColor) -> {
            assertThat(CategoryPalette.isValidIcon(iconAndColor[0])).as(name + " icon").isTrue();
            assertThat(CategoryPalette.isValidColor(iconAndColor[1])).as(name + " colour").isTrue();
        });
    }

    /** A token one app does not know is drawn there as a grey tag. Each app's own test asks the same of this file. */
    @Test
    void bothAppsKnowEveryIconAndColour() throws IOException {
        assertThat(CategoryPalette.ICONS).hasSize(93);
        assertThat(CategoryPalette.COLORS).hasSize(18);
        assertThat(entries("frontend", "ICON_COMPONENTS").keySet()).containsExactlyInAnyOrderElementsOf(CategoryPalette.ICONS.keySet());
        assertThat(entries("mobile", "ICON_NAMES").keySet()).containsExactlyInAnyOrderElementsOf(CategoryPalette.ICONS.keySet());
        assertThat(entries("frontend", "COLOR_HEX")).containsExactlyInAnyOrderEntriesOf(CategoryPalette.COLORS);
        assertThat(entries("mobile", "COLOR_HEX")).containsExactlyInAnyOrderEntriesOf(CategoryPalette.COLORS);
    }

    /** A phone build from before the larger set draws every icon it does not know as the same grey tag. */
    @Test
    void anOlderPhoneIsOfferedOnlyWhatItCanDraw() {
        assertThat(CategoryPalette.iconsToOffer(false).keySet()).containsExactlyElementsOf(List.of(
                "tag", "home", "shopping-cart", "utensils", "car", "zap", "shopping-bag", "heart-pulse", "film",
                "trending-up", "percent", "repeat", "users", "landmark", "shield", "graduation-cap", "refresh-cw",
                "plane", "gift", "paw-print", "sofa", "receipt", "banknote", "briefcase", "arrow-down-circle", "scissors"));
        assertThat(CategoryPalette.colorsToOffer(false).keySet())
                .containsExactly("gray", "blue", "green", "red", "orange", "yellow", "purple", "pink", "teal");
        assertThat(CategoryPalette.iconsToOffer(true)).isEqualTo(CategoryPalette.ICONS);
        assertThat(CategoryPalette.colorsToOffer(true)).isEqualTo(CategoryPalette.COLORS);
    }

    /** Token to value, from one of the object literals in an app's categoryIcons.ts. */
    private static Map<String, String> entries(String app, String constant) throws IOException {
        String file = Files.readString(Path.of("..", app, "src", "lib", "categoryIcons.ts"));
        int from = file.indexOf("export const " + constant);
        assertThat(from).as(constant + " in " + app).isNotNegative();
        String body = file.substring(file.indexOf("= {", from) + 3, file.indexOf("\n};", from));
        Map<String, String> found = new LinkedHashMap<>();
        var entry = Pattern.compile("'?([a-z][a-z0-9-]*)'?: '?([\\w#-]+)'?,").matcher(body);
        while (entry.find()) found.put(entry.group(1), entry.group(2));
        return found;
    }
}
