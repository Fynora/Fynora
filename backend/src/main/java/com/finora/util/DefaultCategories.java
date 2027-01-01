package com.finora.util;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;

/**
 * The categories every user has: seeded at registration (AuthService), backfilled for existing
 * users by migrations, and system rows a user cannot rename or delete. Also the only names that
 * may travel between users -- the shared corpus and admin global rules name one of these, never a
 * category one user made for themselves (see {@link #canonical}).
 */
public final class DefaultCategories {

    // Mirrors the prototype's starter category list, expanded (see V11 migration, which backfills
    // the same additions for existing users) beyond the original 13 to cover common real-life
    // cases the first pass didn't: repaying a friend, EMIs, insurance premiums, and so on, so users
    // aren't stuck recategorizing everything as "Other" or hand-creating categories one at a time.
    //
    // No two have the same icon and colour together (V403, which gave existing accounts these looks).
    // Changing one needs a migration too, and a token only newer phone builds know waits for the stores.
    private static final Map<String, String[]> ICON_AND_COLOR = new LinkedHashMap<>();
    static {
        ICON_AND_COLOR.put("Salary", new String[]{"briefcase", "olive"});
        // Money a bank or card pays you -- interest credited, cashback (V246, Sid 2026-10-02). Next
        // to Salary as the other money-in category. Routed by BankActivityCategory.
        ICON_AND_COLOR.put("Interest & Cashback", new String[]{"coins", "indigo"});
        ICON_AND_COLOR.put("Rent", new String[]{"home", "purple"});
        // Pay for a cook, maid, driver, gardener, watchman or dhobi (V349, Sid 2026-11-28: one
        // category, not one per role). Filed by a person's relationship tag. Next to
        // Rent: both are what running a home costs.
        ICON_AND_COLOR.put("Household help", new String[]{"spray-can", "sky"});
        ICON_AND_COLOR.put("Groceries", new String[]{"shopping-basket", "green"});
        ICON_AND_COLOR.put("Dining", new String[]{"utensils", "orange"});
        ICON_AND_COLOR.put("Transport", new String[]{"car-front", "blue"});
        ICON_AND_COLOR.put("Utilities", new String[]{"zap", "teal"});
        ICON_AND_COLOR.put("Shopping", new String[]{"shopping-bag", "pink"});
        ICON_AND_COLOR.put("Health", new String[]{"heart-pulse", "red"});
        // Salons and beauty parlours (V247, Sid 2026-10-02). Routed by ShopTradeCategory.
        ICON_AND_COLOR.put("Personal Care", new String[]{"scissors", "rose"});
        ICON_AND_COLOR.put("Entertainment", new String[]{"clapperboard", "magenta"});
        ICON_AND_COLOR.put("Investments", new String[]{"sprout", "forest"});
        ICON_AND_COLOR.put("Fees/Interest", new String[]{"percent", "slate"});
        ICON_AND_COLOR.put("Transfer", new String[]{"arrow-left-right", "gray"});
        ICON_AND_COLOR.put("Friend Repayment", new String[]{"heart-handshake", "teal"});
        // The 26th category (named "Paid a Person" in V123, renamed direction-neutral by V124 --
        // the detector never looked at direction, so an outbound-sounding name was wrong for the
        // ~23% of its rows that are money received). Placed next to its two nearest neighbours so a
        // user reading their category list meets the three people-shaped options together. This is
        // where CategorizationService.P2P_CATEGORY routes a structurally-detected payment to a
        // named individual. Deliberately a WEAKER claim than either neighbour -- "Transfer" asserts
        // no spending occurred and "Friend Repayment" asserts a debt was settled, and the detector
        // has evidence for neither. See P2P_CATEGORY's own comment for why this stopped being
        // "Transfer".
        ICON_AND_COLOR.put("Personal Transfer", new String[]{"users", "sky"});
        ICON_AND_COLOR.put("Loan EMI", new String[]{"landmark", "brown"});
        ICON_AND_COLOR.put("Insurance", new String[]{"shield", "navy"});
        ICON_AND_COLOR.put("Education", new String[]{"graduation-cap", "indigo"});
        ICON_AND_COLOR.put("Subscriptions", new String[]{"tv", "yellow"});
        ICON_AND_COLOR.put("Travel", new String[]{"plane", "sky"});
        ICON_AND_COLOR.put("Gifts & Donations", new String[]{"gift", "rose"});
        ICON_AND_COLOR.put("Pets", new String[]{"paw-print", "brown"});
        ICON_AND_COLOR.put("Home & Furnishing", new String[]{"sofa", "yellow"});
        ICON_AND_COLOR.put("Taxes", new String[]{"receipt", "slate"});
        ICON_AND_COLOR.put("Cash Withdrawal", new String[]{"banknote", "forest"});
        ICON_AND_COLOR.put("Business Expenses", new String[]{"building-2", "navy"});
        ICON_AND_COLOR.put("Other", new String[]{"tag", "gray"});
    }

    private static final Map<String, String> BY_KEY = new LinkedHashMap<>();
    static {
        for (String name : ICON_AND_COLOR.keySet()) BY_KEY.put(key(name), name);
    }

    private DefaultCategories() {}

    /** Name to {icon, color}, in seeding order. */
    public static Map<String, String[]> iconAndColor() {
        return Collections.unmodifiableMap(ICON_AND_COLOR);
    }

    /**
     * The default category this name means, in its seeded spelling -- trimmed and ignoring case,
     * the same way {@code CategorizationService.resolveOrCreateCategory} matches -- or empty when
     * the name is not a default category (one a user made themselves, or blank/null).
     */
    public static Optional<String> canonical(String name) {
        if (name == null) return Optional.empty();
        return Optional.ofNullable(BY_KEY.get(key(name)));
    }

    private static String key(String name) {
        return name.trim().toLowerCase(Locale.ROOT);
    }
}
