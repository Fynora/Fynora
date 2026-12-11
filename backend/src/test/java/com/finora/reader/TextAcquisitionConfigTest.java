package com.finora.reader;

import com.finora.imports.pdf.PdfTextExtractor;
import com.finora.imports.pdf.acquisition.DocumentTextAcquirer;
import com.finora.imports.pdf.acquisition.NativePdfAcquirer;
import com.finora.imports.pdf.acquisition.RoutingTextAcquirer;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * FYN-04: the switch itself, through Spring's real condition handling. Off (the default) the
 * pipeline gets in-process routing and no reader client exists; on, it gets the reader service;
 * on but unconfigured, the API refuses to start rather than quietly reading in-process.
 */
class TextAcquisitionConfigTest {

    @Configuration
    static class Routing {
        @Bean
        RoutingTextAcquirer routingTextAcquirer() {
            return new RoutingTextAcquirer(new NativePdfAcquirer(new PdfTextExtractor()), List.of());
        }
    }

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withUserConfiguration(Routing.class, ReaderClient.class, TextAcquisitionConfig.class);

    @Test
    void offByDefault_thePipelineReadsInProcess() {
        runner.run(context -> {
            assertThat(context).hasNotFailed().doesNotHaveBean(ReaderClient.class);
            assertThat(context.getBean(DocumentTextAcquirer.class)).isInstanceOf(RoutingTextAcquirer.class);
            assertThat(context.getBean(com.finora.imports.pdf.StatementPdfChecks.class))
                    .isInstanceOf(com.finora.imports.pdf.LocalStatementPdfChecks.class);
        });
    }

    @Test
    void switchedOn_thePipelineReadsThroughTheReaderService() {
        runner.withPropertyValues("app.reader.enabled=true", "app.reader.url=http://reader.internal:8090",
                "app.reader.token=" + LocalReader.TOKEN).run(context -> {
            assertThat(context).hasNotFailed().hasSingleBean(ReaderClient.class);
            assertThat(context.getBean(DocumentTextAcquirer.class)).isInstanceOf(RemoteTextAcquirer.class);
            // Phase 2: the "open and check" questions follow the same switch.
            assertThat(context.getBean(com.finora.imports.pdf.StatementPdfChecks.class))
                    .isInstanceOf(RemoteStatementPdfChecks.class);
        });
    }

    @Test
    void switchedOnWithoutAUrlOrTokenTheApiDoesNotStart() {
        runner.withPropertyValues("app.reader.enabled=true", "app.reader.token=" + LocalReader.TOKEN)
                .run(context -> assertThat(context).hasFailed());
        runner.withPropertyValues("app.reader.enabled=true", "app.reader.url=http://reader.internal:8090",
                "app.reader.token=short").run(context -> assertThat(context).hasFailed());
    }
}
