package com.finora.reader;

import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.pdf.PdfTextExtractor;
import com.finora.imports.pdf.acquisition.AcquiredDocument;
import com.finora.imports.pdf.acquisition.NativePdfAcquirer;
import com.finora.imports.pdf.acquisition.RoutingTextAcquirer;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
import com.finora.imports.pdf.fixtures.ScannedPdfFixture;
import com.finora.imports.pdf.ocr.TesseractEngine;
import com.finora.imports.pdf.ocr.TesseractRecogniser;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

/**
 * FYN-04: what the API gets from the reader service is, value for value, what reading in-process
 * gives -- and every way the reader can fail reaches the API as the right exception.
 *
 * <p>Equivalence is checked over every synthetic statement {@link PdfFixtureBuilder} can build (no
 * real statement anywhere), comparing whole {@link AcquiredDocument} records: every run's text,
 * coordinates, width, height, confidence and source, and the content-damage report. A float that
 * did not survive JSON would fail here.
 */
class ReaderClientTest {

    private static LocalReader reader;
    private static final NativePdfAcquirer LOCAL_NATIVE = new NativePdfAcquirer(new PdfTextExtractor());
    private static final RoutingTextAcquirer LOCAL_ROUTED =
            new RoutingTextAcquirer(LOCAL_NATIVE, List.of(new TesseractRecogniser()));

    @BeforeAll
    static void startReader() throws Exception {
        reader = LocalReader.start();
    }

    @AfterAll
    static void stopReader() {
        reader.close();
    }

    static List<Map.Entry<String, byte[]>> everyFixture() throws Exception {
        List<Map.Entry<String, byte[]>> fixtures = new ArrayList<>();
        for (Method method : PdfFixtureBuilder.class.getDeclaredMethods()) {
            if (Modifier.isPublic(method.getModifiers()) && Modifier.isStatic(method.getModifiers())
                    && method.getParameterCount() == 0 && method.getReturnType() == byte[].class
                    && method.getName().startsWith("build")) {
                fixtures.add(Map.entry(method.getName(), (byte[]) method.invoke(null)));
            }
        }
        return fixtures;
    }

    @Test
    void everySyntheticStatementReadsTheSameThroughTheReaderAsInProcess() throws Exception {
        List<Map.Entry<String, byte[]>> fixtures = everyFixture();
        assertThat(fixtures).as("the fixture corpus").hasSizeGreaterThan(50);
        int runs = 0;
        for (Map.Entry<String, byte[]> fixture : fixtures) {
            AcquiredDocument local = LOCAL_NATIVE.acquire(fixture.getValue(), null);
            assertThat(reader.client.read(fixture.getValue(), null, ReaderProtocol.MODE_NATIVE))
                    .as("native, %s", fixture.getKey()).isEqualTo(local);
            assertThat(reader.client.read(fixture.getValue(), null, ReaderProtocol.MODE_ROUTED))
                    .as("routed, %s", fixture.getKey()).isEqualTo(LOCAL_ROUTED.acquire(fixture.getValue(), null));
            runs += local.runs().size();
        }
        assertThat(runs).as("text runs compared").isGreaterThan(1_000);
    }

    @Test
    void aLockedStatementOpensThroughTheReaderWithItsPassword_andRefusesWithoutIt() throws Exception {
        byte[] locked = PdfFixtureBuilder.encrypt(PdfFixtureBuilder.buildChainedOldestFirstRunningBalanceSample(), "s3cr€t ü");

        assertThat(reader.client.read(locked, "s3cr€t ü", ReaderProtocol.MODE_NATIVE))
                .as("a password with non-ASCII characters survives the header")
                .isEqualTo(LOCAL_NATIVE.acquire(locked, "s3cr€t ü"));

        ApiException missing = catchThrowableOfType(ApiException.class,
                () -> reader.client.read(locked, null, ReaderProtocol.MODE_NATIVE));
        ApiException localMissing = catchThrowableOfType(ApiException.class, () -> LOCAL_NATIVE.acquire(locked, null));
        assertThat(missing.getCode()).isEqualTo(localMissing.getCode());
        assertThat(missing.getMessage()).isEqualTo(localMissing.getMessage());
        assertThat(missing.getStatus()).isEqualTo(localMissing.getStatus());
    }

    @Test
    void aDamagedFileIsRefusedWithTheSameCodeAndMessageAsInProcess() {
        byte[] broken = "%PDF-1.4 not really".getBytes();
        ApiException remote = catchThrowableOfType(ApiException.class,
                () -> reader.client.read(broken, null, ReaderProtocol.MODE_ROUTED));
        ApiException local = catchThrowableOfType(ApiException.class, () -> LOCAL_ROUTED.acquire(broken, null));
        assertThat(remote.getCode()).isEqualTo(ErrorCode.IMPORT_CORRUPT_PDF).isEqualTo(local.getCode());
        assertThat(remote.getMessage()).isEqualTo(local.getMessage());
    }

    @Test
    void inspectAnswersTheConvertersThreeQuestions() throws Exception {
        byte[] plain = PdfFixtureBuilder.buildChainedOldestFirstRunningBalanceSample();
        byte[] locked = PdfFixtureBuilder.encrypt(plain, "pw");

        assertThat(reader.client.inspect(plain, null))
                .isEqualTo(new ReaderProtocol.Inspection(false, null, 1, false));
        assertThat(reader.client.inspect(plain, "ignored"))
                .as("a password sent with an unlocked file is ignored")
                .isEqualTo(new ReaderProtocol.Inspection(false, null, 1, false));
        assertThat(reader.client.inspect(locked, null))
                .isEqualTo(new ReaderProtocol.Inspection(true, null, null, false));
        assertThat(reader.client.inspect(locked, "wrong"))
                .isEqualTo(new ReaderProtocol.Inspection(true, false, null, false));
        assertThat(reader.client.inspect(locked, "pw"))
                .isEqualTo(new ReaderProtocol.Inspection(true, true, 1, false));
        assertThat(reader.client.inspect("%PDF-1.4 broken".getBytes(), null))
                .isEqualTo(new ReaderProtocol.Inspection(false, null, null, true));
    }

    /** OCR runs in the reader too. Needs the tesseract binary; skipped where it is not installed. */
    @Test
    void aScannedStatementIsRecognisedThroughTheReader_secondLookIncluded() throws Exception {
        Assumptions.assumeTrue(TesseractEngine.available(), "tesseract not installed here");
        byte[] scanned = ScannedPdfFixture.scan(PdfFixtureBuilder.buildChainedOldestFirstRunningBalanceSample());

        AcquiredDocument remote = reader.client.read(scanned, null, ReaderProtocol.MODE_ROUTED);
        assertThat(remote).isEqualTo(LOCAL_ROUTED.acquire(scanned, null));
        assertThat(remote.recognisedRuns()).as("recognised, not native").isNotEmpty();

        Optional<AcquiredDocument> second = reader.client.secondLook(scanned, null);
        assertThat(second).isEqualTo(LOCAL_ROUTED.secondLook(scanned, null));
        assertThat(new RemoteTextAcquirer(reader.client, ReaderProtocol.MODE_NATIVE).secondLook(scanned, null))
                .as("the converter's native-only reader never asks for one").isEmpty();
    }

    // ---- the reader failing ------------------------------------------------------------------

    @Test
    void nothingListeningIsUnavailable() throws Exception {
        int closedPort;
        try (java.net.ServerSocket socket = new java.net.ServerSocket(0)) {
            closedPort = socket.getLocalPort();
        }
        ReaderClient client = new ReaderClient("http://127.0.0.1:" + closedPort, LocalReader.TOKEN, 1, 5);
        assertThatThrownBy(() -> client.read(new byte[] {1}, null, ReaderProtocol.MODE_ROUTED))
                .isInstanceOf(StatementReaderUnavailableException.class);
    }

    @Test
    void aWrongTokenIsUnavailable_neverMistakenForADocumentProblem() {
        ReaderClient client = new ReaderClient("http://127.0.0.1:" + reader.port,
                "a-different-token-that-the-reader-rejects", 1, 5);
        assertThatThrownBy(() -> client.read(new byte[] {1}, null, ReaderProtocol.MODE_ROUTED))
                .isInstanceOf(StatementReaderUnavailableException.class)
                .hasMessageContaining("401");
    }

    @Test
    void busyIsUnavailable_andAReadPastTheDeadlineIsATimeout() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch inside = new CountDownLatch(1);
        ReaderServer.Readers stuck = new ReaderServer.Readers(blocking(inside, release), blocking(inside, release));
        try (LocalReader slow = LocalReader.start(stuck, 1, Duration.ofSeconds(1), Duration.ofSeconds(30), () -> {})) {
            Thread first = new Thread(() -> catchThrowableOfType(StatementReaderTimeoutException.class,
                    () -> slow.client.read(new byte[] {1}, null, ReaderProtocol.MODE_ROUTED)));
            first.start();
            assertThat(inside.await(5, TimeUnit.SECONDS)).isTrue();

            assertThatThrownBy(() -> slow.client.read(new byte[] {1}, null, ReaderProtocol.MODE_ROUTED))
                    .as("the only slot is taken").isInstanceOf(StatementReaderUnavailableException.class)
                    .hasMessageContaining("503");

            first.join(10_000);
            assertThat(first.isAlive()).isFalse();
            assertThatThrownBy(() -> slow.client.read(new byte[] {1}, null, ReaderProtocol.MODE_ROUTED))
                    .as("still busy: a read past its deadline keeps its slot until it really ends")
                    .isInstanceOf(StatementReaderUnavailableException.class);
        } finally {
            release.countDown();
        }
    }

    @Test
    void aClientRequiresAUrlAndALongEnoughToken() {
        assertThatThrownBy(() -> new ReaderClient("", LocalReader.TOKEN, 1, 5)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new ReaderClient("http://reader", "short", 1, 5)).isInstanceOf(IllegalStateException.class);
        new ReaderClient("http://reader/", LocalReader.TOKEN, 1, 5);
    }

    static com.finora.imports.pdf.acquisition.DocumentTextAcquirer blocking(CountDownLatch inside, CountDownLatch release) {
        return new com.finora.imports.pdf.acquisition.DocumentTextAcquirer() {
            @Override public AcquiredDocument acquire(byte[] bytes, String password) {
                inside.countDown();
                try {
                    while (!release.await(50, TimeUnit.MILLISECONDS)) {
                        // Ignores interrupts, like PDFBox.
                    }
                } catch (InterruptedException ignored) {
                    // keep going, like PDFBox
                    try { release.await(); } catch (InterruptedException again) { Thread.currentThread().interrupt(); }
                }
                return AcquiredDocument.of(List.of());
            }
            @Override public boolean supports(byte[] bytes) { return true; }
        };
    }

    /**
     * An answer bigger than the cap is the document's problem, refused like a PDF past the page cap,
     * before it can fill this process's memory. Exactly at the cap is fine; one byte over is not.
     */
    @Test
    void anAnswerPastTheCapIsRefusedAsTooLarge_oneAtTheCapIsNot() throws Exception {
        byte[] pdf = PdfFixtureBuilder.buildChainedOldestFirstRunningBalanceSample();
        AcquiredDocument local = LOCAL_NATIVE.acquire(pdf, null);
        long exact = ReaderProtocol.mapper().writeValueAsBytes(local).length;
        String url = "http://127.0.0.1:" + reader.port;

        ReaderClient atCap = new ReaderClient(url, LocalReader.TOKEN, 3, 60, exact);
        assertThat(atCap.read(pdf, null, ReaderProtocol.MODE_NATIVE)).isEqualTo(local);

        ReaderClient underCap = new ReaderClient(url, LocalReader.TOKEN, 3, 60, exact - 1);
        ApiException refused = catchThrowableOfType(ApiException.class,
                () -> underCap.read(pdf, null, ReaderProtocol.MODE_NATIVE));
        assertThat(refused.getCode()).isEqualTo(ErrorCode.IMPORT_PDF_TOO_LARGE);
    }
}
