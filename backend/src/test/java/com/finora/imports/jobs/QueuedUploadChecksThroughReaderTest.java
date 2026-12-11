package com.finora.imports.jobs;

import com.finora.imports.pdf.StatementPdfChecks;
import com.finora.reader.LocalReader;
import com.finora.reader.RemoteStatementPdfChecks;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;

/** FYN-04 phase 2: every queued-upload check, with the PDF opened by a real reader service. */
class QueuedUploadChecksThroughReaderTest extends QueuedUploadChecksTest {

    private static LocalReader reader;

    @BeforeAll
    static void startReader() throws Exception {
        reader = LocalReader.start();
    }

    @AfterAll
    static void stopReader() {
        reader.close();
    }

    @Override
    StatementPdfChecks pdf() {
        return new RemoteStatementPdfChecks(reader.client);
    }
}
