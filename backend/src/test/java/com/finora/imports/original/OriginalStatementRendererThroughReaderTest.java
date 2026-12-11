package com.finora.imports.original;

import com.finora.reader.LocalReader;
import com.finora.reader.RemoteStatementPdfChecks;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;

/**
 * FYN-04 phase 2. Every original-view test, with the PDF opened by a real reader service instead of
 * in this process: same page counts, same images, same refusals with the same status and words.
 */
class OriginalStatementRendererThroughReaderTest extends OriginalStatementRendererTest {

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
    OriginalStatementRenderer renderer() {
        return new OriginalStatementRenderer(new RemoteStatementPdfChecks(reader.client));
    }
}
