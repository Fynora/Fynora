package com.finora.imports.jobs;

import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.StatementUpload;
import com.finora.imports.passwords.StatementPasswordService;
import com.finora.imports.pdf.LocalStatementPdfChecks;
import com.finora.imports.pdf.StatementPdfChecks;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * The queued upload's password checks. {@code QueuedUploadChecksThroughReaderTest} runs every test
 * with the PDF opened by the reader service (FYN-04 phase 2).
 */
class QueuedUploadChecksTest {

    static final String PASSWORD = "synthetic-pw";

    StatementPdfChecks pdf() {
        return new LocalStatementPdfChecks();
    }

    private QueuedUploadChecks checks() {
        StatementPasswordService passwords = mock(StatementPasswordService.class);
        when(passwords.enabled()).thenReturn(true);
        return new QueuedUploadChecks(passwords, pdf());
    }

    private static MockMultipartFile file(byte[] content) {
        return new MockMultipartFile("file", "statement.pdf", "application/pdf", content);
    }

    private static byte[] open() throws Exception {
        return PdfFixtureBuilder.buildChainedOldestFirstRunningBalanceSample();
    }

    @Test
    void anOpenPdfKeepsNoPassword() throws Exception {
        assertThat(checks().passwordToSave(file(open()), StatementUpload.Format.PDF, true, PASSWORD)).isNull();
    }

    @Test
    void aLockedPdfWithoutConsentIsAskedForItsPassword() throws Exception {
        byte[] locked = PdfFixtureBuilder.encrypt(open(), PASSWORD);

        Throwable thrown = catchThrowable(() ->
                checks().passwordToSave(file(locked), StatementUpload.Format.PDF, false, PASSWORD));

        assertThat(((ApiException) thrown).getCode()).isEqualTo(ErrorCode.IMPORT_PDF_PASSWORD_REQUIRED);
    }

    @Test
    void aLockedPdfWithTheWrongPasswordIsRefused() throws Exception {
        byte[] locked = PdfFixtureBuilder.encrypt(open(), PASSWORD);

        Throwable thrown = catchThrowable(() ->
                checks().passwordToSave(file(locked), StatementUpload.Format.PDF, true, "wrong-pw"));

        assertThat(((ApiException) thrown).getCode()).isEqualTo(ErrorCode.IMPORT_PDF_PASSWORD_INVALID);
    }

    @Test
    void aLockedPdfWithItsPasswordAndConsentKeepsIt() throws Exception {
        byte[] locked = PdfFixtureBuilder.encrypt(open(), PASSWORD);

        assertThat(checks().passwordToSave(file(locked), StatementUpload.Format.PDF, true, PASSWORD))
                .isEqualTo(PASSWORD);
    }

    /** FYN-04 phase 2: a reader that is down is "busy, try again", never a locked file let into the queue. */
    @Test
    void aReaderThatIsDownIsBusy() throws Exception {
        StatementPdfChecks down = mock(StatementPdfChecks.class);
        when(down.needsPassword(org.mockito.ArgumentMatchers.any()))
                .thenThrow(new com.finora.reader.StatementReaderUnavailableException("down"));
        StatementPasswordService passwords = mock(StatementPasswordService.class);
        QueuedUploadChecks checks = new QueuedUploadChecks(passwords, down);

        Throwable thrown = catchThrowable(() ->
                checks.passwordToSave(file(open()), StatementUpload.Format.PDF, false, null));

        assertThat(((ApiException) thrown).getCode()).isEqualTo(ErrorCode.IMPORT_SYSTEM_BUSY);
    }

    @Test
    void aCsvIsNotOpened() throws Exception {
        assertThat(checks().passwordToSave(file("a,b".getBytes()), StatementUpload.Format.CSV, true, PASSWORD))
                .isNull();
    }
}
