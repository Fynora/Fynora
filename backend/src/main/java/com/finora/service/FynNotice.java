package com.finora.service;

/**
 * The version of the text shown before a person's first typed question, saying what typing sends to the AI. The text is in
 * the apps, next to the same version (FYN_NOTICE in frontend/src/lib/fyn.ts and mobile/src/lib/fyn.ts). When what is sent
 * changes in substance, change the text and all three versions together: everyone is then asked again.
 */
public final class FynNotice {

    public static final String CURRENT_VERSION = "2026-12";

    private FynNotice() {}
}
