package com.finora.util;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The finite icon/color token vocabulary a Category's icon/color columns are validated against.
 * Deliberately closed rather than accepting arbitrary lucide-react names or hex codes -- every
 * category (system and user) renders from the same small, curated palette.
 */
public final class CategoryPalette {

    private CategoryPalette() {}

    public static final Map<String, String> ICONS;
    static {
        Map<String, String> temp = new LinkedHashMap<>();
        temp.put("tag", "Tag");
        temp.put("home", "Home");
        temp.put("shopping-cart", "Groceries");
        temp.put("utensils", "Dining");
        temp.put("car", "Transport");
        temp.put("zap", "Utilities");
        temp.put("shopping-bag", "Shopping");
        temp.put("heart-pulse", "Health");
        temp.put("film", "Entertainment");
        temp.put("trending-up", "Investing");
        temp.put("percent", "Fees");
        temp.put("repeat", "Transfer");
        temp.put("users", "People");
        temp.put("landmark", "Loan");
        temp.put("shield", "Insurance");
        temp.put("graduation-cap", "Education");
        temp.put("refresh-cw", "Subscription");
        temp.put("plane", "Travel");
        temp.put("gift", "Gifts");
        temp.put("paw-print", "Pets");
        temp.put("sofa", "Home & Furnishing");
        temp.put("receipt", "Taxes");
        temp.put("banknote", "Cash");
        temp.put("briefcase", "Business");
        temp.put("arrow-down-circle", "Income");
        temp.put("scissors", "Personal care");
        // Added after the first phone builds: see FIRST_ICONS.
        temp.put("coffee", "Coffee");
        temp.put("cookie", "Cookie");
        temp.put("pizza", "Pizza");
        temp.put("sandwich", "Sandwich");
        temp.put("soup", "Soup");
        temp.put("ice-cream-cone", "Ice cream");
        temp.put("cake-slice", "Cake");
        temp.put("wine", "Wine");
        temp.put("apple", "Apple");
        temp.put("milk", "Milk");
        temp.put("shopping-basket", "Shopping basket");
        temp.put("droplets", "Water drops");
        temp.put("flame", "Flame");
        temp.put("wifi", "Wi-Fi");
        temp.put("smartphone", "Phone");
        temp.put("tv", "TV");
        temp.put("washing-machine", "Washing machine");
        temp.put("wrench", "Wrench");
        temp.put("spray-can", "Cleaning spray");
        temp.put("key", "Key");
        temp.put("lightbulb", "Light bulb");
        temp.put("car-front", "Car");
        temp.put("bike", "Bike");
        temp.put("bus", "Bus");
        temp.put("train-front", "Train");
        temp.put("fuel", "Fuel pump");
        temp.put("square-parking", "Parking");
        temp.put("hotel", "Hotel");
        temp.put("luggage", "Luggage");
        temp.put("tree-palm", "Palm tree");
        temp.put("map-pin", "Map pin");
        temp.put("shirt", "Shirt");
        temp.put("footprints", "Footprints");
        temp.put("watch", "Watch");
        temp.put("gem", "Gem");
        temp.put("glasses", "Glasses");
        temp.put("laptop", "Laptop");
        temp.put("headphones", "Headphones");
        temp.put("sparkles", "Sparkles");
        temp.put("pill", "Pill");
        temp.put("stethoscope", "Stethoscope");
        temp.put("dumbbell", "Dumbbell");
        temp.put("baby", "Baby");
        temp.put("heart-handshake", "Heart handshake");
        temp.put("dog", "Dog");
        temp.put("cat", "Cat");
        temp.put("flower-2", "Flower");
        temp.put("clapperboard", "Clapperboard");
        temp.put("gamepad-2", "Game controller");
        temp.put("music", "Music");
        temp.put("ticket", "Ticket");
        temp.put("volleyball", "Volleyball");
        temp.put("trophy", "Trophy");
        temp.put("camera", "Camera");
        temp.put("party-popper", "Party popper");
        temp.put("book-open", "Book");
        temp.put("pencil", "Pencil");
        temp.put("coins", "Coins");
        temp.put("piggy-bank", "Piggy bank");
        temp.put("sprout", "Sprout");
        temp.put("credit-card", "Credit card");
        temp.put("building-2", "Building");
        temp.put("hand-heart", "Hand and heart");
        temp.put("undo-2", "Undo arrow");
        temp.put("arrow-left-right", "Left and right arrows");
        temp.put("star", "Star");
        temp.put("globe", "Globe");
        ICONS = Collections.unmodifiableMap(temp);
    }

    public static final Map<String, String> COLORS;
    static {
        Map<String, String> temp = new LinkedHashMap<>();
        temp.put("gray", "#6b7280");
        temp.put("blue", "#2563eb");
        temp.put("green", "#16a34a");
        temp.put("red", "#dc2626");
        temp.put("orange", "#ea580c");
        temp.put("yellow", "#d97706");
        temp.put("purple", "#7c3aed");
        temp.put("pink", "#db2777");
        temp.put("teal", "#0d9488");
        // Added after the first phone builds: see FIRST_COLORS.
        temp.put("olive", "#4d7c0f");
        temp.put("forest", "#166534");
        temp.put("sky", "#0284c7");
        temp.put("navy", "#1e40af");
        temp.put("indigo", "#4f46e5");
        temp.put("magenta", "#c026d3");
        temp.put("rose", "#be123c");
        temp.put("brown", "#92400e");
        temp.put("slate", "#334155");
        COLORS = Collections.unmodifiableMap(temp);
    }

    /**
     * How many entries, from the start, the first phone builds know. Those builds draw every icon they do
     * not know as the same grey tag, so their picker is offered only these; a newer client asks for all.
     */
    private static final int FIRST_ICONS = 26;
    private static final int FIRST_COLORS = 9;

    /** The icons to offer in a picker, in order. */
    public static Map<String, String> iconsToOffer(boolean all) {
        return all ? ICONS : first(ICONS, FIRST_ICONS);
    }

    /** The colours to offer in a picker, in order. */
    public static Map<String, String> colorsToOffer(boolean all) {
        return all ? COLORS : first(COLORS, FIRST_COLORS);
    }

    private static Map<String, String> first(Map<String, String> from, int count) {
        Map<String, String> some = new LinkedHashMap<>();
        from.entrySet().stream().limit(count).forEach(e -> some.put(e.getKey(), e.getValue()));
        return Collections.unmodifiableMap(some);
    }

    public static boolean isValidIcon(String token) {
        return token != null && ICONS.containsKey(token);
    }

    public static boolean isValidColor(String token) {
        return token != null && COLORS.containsKey(token);
    }
}
