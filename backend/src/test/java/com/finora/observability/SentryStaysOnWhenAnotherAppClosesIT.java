package com.finora.observability;

import io.sentry.Sentry;
import io.sentry.spring.boot.jakarta.SentryAutoConfiguration;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.parallel.Isolated;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Spring keeps a limited number of test apps open and closes the oldest to make room. That must not
 * switch Sentry off for the test that is running: see {@link KeepSentryOpenInTests}.
 */
@Isolated
class SentryStaysOnWhenAnotherAppClosesIT {

    @Configuration
    @Import(SentryAutoConfiguration.class)
    static class OnlySentry {
    }

    @AfterEach
    void switchSentryOffAgain() {
        Sentry.close();
    }

    @Test
    void closingAnOlderAppLeavesReportingOn() {
        try (FakeSentry sentry = new FakeSentry()) {
            ConfigurableApplicationContext older = start(sentry);
            try (ConfigurableApplicationContext running = start(sentry)) {
                older.close();

                Sentry.captureMessage("sent after the older app closed");
                Sentry.flush(5_000);

                assertThat(running.isActive()).isTrue();
                assertThat(sentry.events()).hasSize(1);
            }
        }
    }

    private static ConfigurableApplicationContext start(FakeSentry sentry) {
        return new SpringApplicationBuilder(OnlySentry.class).web(WebApplicationType.NONE)
                .run("--sentry.dsn=" + sentry.dsn(), "--spring.config.location=optional:classpath:/none/");
    }
}
