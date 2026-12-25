package com.finora.service;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

/** The words are in the apps and the version is checked here: apart, nobody could agree, and so nobody could type. */
class FynNoticeTest {

    @ParameterizedTest
    @ValueSource(strings = {"frontend", "mobile"})
    void theAppsAskForTheVersionTheServerAccepts(String app) throws Exception {
        String source = Files.readString(Path.of("..", app, "src", "lib", "fyn.ts"));
        assertThat(source.substring(source.indexOf("FYN_NOTICE = {"))).startsWith("FYN_NOTICE = {\n  version: '" + FynNotice.CURRENT_VERSION + "',");
    }
}
