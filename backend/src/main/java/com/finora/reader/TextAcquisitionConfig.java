package com.finora.reader;

import com.finora.imports.pdf.acquisition.DocumentTextAcquirer;
import com.finora.imports.pdf.acquisition.RoutingTextAcquirer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;

/**
 * Which acquirer the import pipeline gets when it asks for a {@link DocumentTextAcquirer}
 * (FYN-04): the reader service when {@code app.reader.enabled} is true, otherwise in-process
 * routing exactly as before.
 *
 * <p>This is the one place that decision is made. {@link RoutingTextAcquirer} used to carry
 * {@code @Primary} itself; it no longer does, because the choice now depends on configuration.
 */
@Configuration
public class TextAcquisitionConfig {

    private static final Logger log = LoggerFactory.getLogger(TextAcquisitionConfig.class);

    @Bean
    @Primary
    public DocumentTextAcquirer documentTextAcquirer(RoutingTextAcquirer routing,
                                                     ObjectProvider<ReaderClient> reader) {
        ReaderClient client = reader.getIfAvailable();
        if (client == null) {
            return routing;
        }
        log.info("Statement PDFs are read by the reader service, not in this process");
        return new RemoteTextAcquirer(client, ReaderProtocol.MODE_ROUTED);
    }

    /** Phase 2: the short "open and check" questions, from the same switch as the text above. */
    @Bean
    public com.finora.imports.pdf.StatementPdfChecks statementPdfChecks(ObjectProvider<ReaderClient> reader) {
        ReaderClient client = reader.getIfAvailable();
        return client == null ? new com.finora.imports.pdf.LocalStatementPdfChecks()
                : new RemoteStatementPdfChecks(client);
    }
}
