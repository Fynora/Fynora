package com.finora.activation;

/**
 * What the apps report, once per user and day and never with any detail: the three moments of the import
 * funnel (Gate 2a spec §3), and use of the new Insights page (V388). The fixed list: a client can send
 * only these names, and the table's CHECK constraint holds the same ones.
 */
public enum FunnelEvent {
    /** The import screen was shown: web {@code /app/import}, mobile Import tab gaining focus. */
    IMPORT_SCREEN_OPENED,
    /** A file was picked, before any upload starts -- including one the app then refuses itself. */
    FILE_CHOSEN,
    /** The review of staged rows was shown, from any path. */
    REVIEW_OPENED,
    /** Insights: the page was opened, a category was opened, its payments were opened. */
    INSIGHTS_OPENED, INSIGHTS_CATEGORY_OPENED, INSIGHTS_PAYMENTS_OPENED,
    /** Insights: a row was marked done, that was undone, a row was kept for later. */
    INSIGHTS_ROW_DONE, INSIGHTS_ROW_UNDONE, INSIGHTS_ROW_SAVED,
    /** Insights: a ready question was tapped, "Import a statement" was tapped on the first month's page. */
    INSIGHTS_QUESTION_TAPPED, INSIGHTS_IMPORT_TAPPED
}
