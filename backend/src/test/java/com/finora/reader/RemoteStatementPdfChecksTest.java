package com.finora.reader;

import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.pdf.LocalStatementPdfChecks;
import com.finora.imports.pdf.PdfPageRenderer;
import com.finora.imports.pdf.StatementPdfChecks;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * FYN-04 phase 2. The reader answers the API's "open and check" questions exactly as this process
 * does, file for file -- the remote and the local implementation side by side on the same bytes.
 */
class RemoteStatementPdfChecksTest {

    private static final String PASSWORD = "synthetic-pw";
    private static LocalReader reader;
    private static StatementPdfChecks remote;
    private static final StatementPdfChecks local = new LocalStatementPdfChecks();

    private static byte[] open;
    private static byte[] locked;
    private static final byte[] junk = "%PDF-1.4 not really a pdf".getBytes(StandardCharsets.US_ASCII);

    @BeforeAll
    static void start() throws Exception {
        reader = LocalReader.start();
        remote = new RemoteStatementPdfChecks(reader.client);
        open = PdfFixtureBuilder.buildChainedOldestFirstRunningBalanceSample();
        locked = PdfFixtureBuilder.encrypt(open, PASSWORD);
    }

    @AfterAll
    static void stop() {
        reader.close();
    }

    @Test
    void needsPasswordAgreesWithTheLocalCheck() {
        for (byte[] pdf : new byte[][] {open, locked, junk}) {
            assertThat(remote.needsPassword(pdf)).isEqualTo(local.needsPassword(pdf));
        }
        assertThat(remote.needsPassword(locked)).isTrue();
        assertThat(remote.needsPassword(open)).isFalse();
        assertThat(remote.needsPassword(junk)).as("not a password problem").isFalse();
    }

    @Test
    void opensWithAgreesWithTheLocalCheck() {
        for (byte[] pdf : new byte[][] {open, locked, junk}) {
            for (String password : new String[] {PASSWORD, "wrong-pw"}) {
                assertThat(remote.opensWith(pdf, password)).as("%s", password)
                        .isEqualTo(local.opensWith(pdf, password));
            }
        }
        assertThat(remote.opensWith(locked, PASSWORD)).isTrue();
        assertThat(remote.opensWith(locked, "wrong-pw")).isFalse();
        assertThat(remote.opensWith(open, "wrong-pw")).as("a password is ignored by a file that needs none").isTrue();
    }

    @Test
    void anUnlockedCopyOpensWithoutAPassword() throws Exception {
        byte[] copy = remote.unlockedCopy(locked, PASSWORD);

        assertThat(copy).startsWith('%', 'P', 'D', 'F');
        assertThat(local.needsPassword(copy)).isFalse();
        assertThat(local.pageCount(copy)).isEqualTo(local.pageCount(open));
    }

    @Test
    void aWrongPasswordIsRefusedAsInvalid() {
        Throwable thrown = catchThrowable(() -> remote.unlockedCopy(locked, "wrong-pw"));

        assertThat(thrown).isInstanceOf(ApiException.class);
        assertThat(((ApiException) thrown).getCode()).isEqualTo(ErrorCode.IMPORT_PDF_PASSWORD_INVALID);
    }

    @Test
    void aFileThatWillNotOpenCannotBeUnlocked() {
        Throwable thrown = catchThrowable(() -> remote.unlockedCopy(junk, PASSWORD));

        assertThat(thrown).isInstanceOf(ApiException.class);
        assertThat(((ApiException) thrown).getCode()).isEqualTo(ErrorCode.IMPORT_CORRUPT_PDF);
    }

    @Test
    void pagesAndImagesAreTheSameAsLocal() {
        assertThat(remote.pageCount(open)).isEqualTo(local.pageCount(open));
        assertThat(remote.renderPage(open, 1)).isEqualTo(local.renderPage(open, 1));
    }

    @Test
    void aViewingRefusalCarriesNoCodeLikeTheLocalOne() {
        Throwable remoteRefusal = catchThrowable(() -> remote.renderPage(open, 99));
        Throwable localRefusal = catchThrowable(() -> local.renderPage(open, 99));

        assertThat(remoteRefusal).isInstanceOf(ApiException.class);
        ApiException r = (ApiException) remoteRefusal;
        ApiException l = (ApiException) localRefusal;
        assertThat(r.getStatus()).isEqualTo(HttpStatus.NOT_FOUND).isEqualTo(l.getStatus());
        assertThat(r.getCode()).isNull();
        assertThat(r.getMessage()).isEqualTo(PdfPageRenderer.NO_SUCH_PAGE).isEqualTo(l.getMessage());
    }

    /** Page 0 and a negative page are "not in this statement" too -- not a reader that looks misconfigured. */
    @Test
    void pageZeroAndNegativePagesAreNotFound() {
        for (int page : new int[] {0, -1}) {
            Throwable thrown = catchThrowable(() -> remote.renderPage(open, page));
            assertThat(thrown).as("page %d", page).isInstanceOf(ApiException.class);
            assertThat(((ApiException) thrown).getStatus()).isEqualTo(HttpStatus.NOT_FOUND);
            assertThat(((ApiException) thrown).getCode()).isNull();
        }
    }

    @Test
    void aStoppedCheckIsLeftToTheImport_likeAFileThatWillNotOpen() throws Exception {
        HttpServer fake = answering(504);
        try {
            StatementPdfChecks checks = new RemoteStatementPdfChecks(clientFor(fake.getAddress().getPort()));

            assertThat(checks.needsPassword(open)).isFalse();
            assertThat(checks.opensWith(open, PASSWORD)).isTrue();
            Throwable viewing = catchThrowable(() -> checks.pageCount(open));
            assertThat(viewing).isInstanceOf(ApiException.class);
            assertThat(((ApiException) viewing).getStatus()).isEqualTo(HttpStatus.CONFLICT);
            // Every check on the checks lane: never queued behind long imports.
            assertThat(lanesAsked).containsExactly(
                    ReaderProtocol.INSPECT + " lane=checks", ReaderProtocol.INSPECT + " lane=checks",
                    ReaderProtocol.PAGES + " lane=checks");
        } finally {
            fake.stop(0);
        }
    }

    /** Down: no answer is made up. An upload is told "busy, try again" rather than let through unchecked. */
    @Test
    void aReaderThatIsDownIsUnavailable() throws Exception {
        int closed;
        try (ServerSocket socket = new ServerSocket(0, 0, InetAddress.getLoopbackAddress())) {
            closed = socket.getLocalPort();
        }
        StatementPdfChecks checks = new RemoteStatementPdfChecks(clientFor(closed));

        assertThat(catchThrowable(() -> checks.needsPassword(open)))
                .isInstanceOf(StatementReaderUnavailableException.class);
        assertThat(catchThrowable(() -> checks.unlockedCopy(locked, PASSWORD)))
                .isInstanceOf(StatementReaderUnavailableException.class);
        assertThat(catchThrowable(() -> checks.renderPage(open, 1)))
                .isInstanceOf(StatementReaderUnavailableException.class);
    }

    private static ReaderClient clientFor(int port) {
        return new ReaderClient("http://127.0.0.1:" + port, LocalReader.TOKEN, 3, 10);
    }

    private static final java.util.List<String> lanesAsked = new java.util.concurrent.CopyOnWriteArrayList<>();

    private static HttpServer answering(int status) throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", exchange -> {
            lanesAsked.add(exchange.getRequestURI().getPath() + " lane="
                    + exchange.getRequestHeaders().getFirst(ReaderProtocol.LANE_HEADER));
            exchange.getRequestBody().readAllBytes();
            exchange.sendResponseHeaders(status, -1);
            exchange.close();
        });
        server.start();
        return server;
    }
}
