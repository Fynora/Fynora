package com.finora.service;

/** The questions under "Ask about November" (docs/superpowers/specs/2026-12-24-insights-redesign-design.md, section 12).
 *  The names are sent by the apps and stored with AI texts, so they are never renamed. */
public enum InsightsQuestion {
    /** "Why was Food higher?" */
    HIGHER,
    /** "What went down?" */
    LOWER,
    /** "What was new?" */
    NEW,
    /** "Where did the most go?" */
    MOST_GO,
    /** "Who did I pay most often?" */
    MOST_OFTEN,
    /** "What came back?" */
    MONEY_BACK
}
