package com.finora.reader;

import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.jobs.ExceptionClassifier;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/**
 * FYN-04. The reader stopping a document at its deadline (504) must reach the person and the job
 * worker as the same "took too long to read" answer a parse stopped in this process gives, on the
 * import lane only: the converter answers anonymous visitors with its own codes.
 */
class RemoteTextAcquirerTest {

    private static final byte[] PDF = "%PDF-1.4 synthetic".getBytes(java.nio.charset.StandardCharsets.US_ASCII);

    private final List<String> asked = new CopyOnWriteArrayList<>();
    private HttpServer fake;

    @AfterEach
    void stop() {
        if (fake != null) fake.stop(0);
    }

    private ReaderClient readerAnswering(int status) throws IOException {
        fake = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        fake.createContext("/", exchange -> {
            asked.add(exchange.getRequestURI().getPath() + " lane="
                    + exchange.getRequestHeaders().getFirst(ReaderProtocol.LANE_HEADER));
            exchange.getRequestBody().readAllBytes();
            exchange.sendResponseHeaders(status, -1);
            exchange.close();
        });
        fake.start();
        return new ReaderClient("http://127.0.0.1:" + fake.getAddress().getPort(), LocalReader.TOKEN, 3, 10);
    }

    @Test
    void anImportReadStoppedAtTheReadersDeadlineIsAParseTimeout() throws Exception {
        RemoteTextAcquirer acquirer = new RemoteTextAcquirer(readerAnswering(504), ReaderProtocol.MODE_ROUTED);

        Throwable thrown = catchThrowable(() -> acquirer.acquire(PDF, null));

        assertThat(thrown).isInstanceOf(ApiException.class)
                .hasCauseInstanceOf(StatementReaderTimeoutException.class);
        assertThat(((ApiException) thrown).getCode()).isEqualTo(ErrorCode.IMPORT_PARSE_TIMED_OUT);
        // The job worker's treatment: no retry (the same bytes take the same time), held for triage.
        assertThat(new ExceptionClassifier().classify(thrown)).isEqualTo(ErrorCode.RetryPolicy.FAIL_FAST);
        assertThat(asked).containsExactly(ReaderProtocol.READ + " lane=null");
    }

    @Test
    void anImportSecondLookStoppedAtTheReadersDeadlineIsAParseTimeout() throws Exception {
        RemoteTextAcquirer acquirer = new RemoteTextAcquirer(readerAnswering(504), ReaderProtocol.MODE_ROUTED);

        Throwable thrown = catchThrowable(() -> acquirer.secondLook(PDF, null));

        assertThat(thrown).isInstanceOf(ApiException.class);
        assertThat(((ApiException) thrown).getCode()).isEqualTo(ErrorCode.IMPORT_PARSE_TIMED_OUT);
        assertThat(asked).containsExactly(ReaderProtocol.SECOND_LOOK + " lane=null");
    }

    @Test
    void aConverterReadStoppedAtTheReadersDeadlineKeepsTheBareTimeout() throws Exception {
        RemoteTextAcquirer acquirer = new RemoteTextAcquirer(readerAnswering(504), ReaderProtocol.MODE_NATIVE,
                ReaderClient.Lane.CONVERTER);

        Throwable thrown = catchThrowable(() -> acquirer.acquire(PDF, null));

        assertThat(thrown).isExactlyInstanceOf(StatementReaderTimeoutException.class);
        assertThat(asked).containsExactly(ReaderProtocol.READ + " lane=" + ReaderProtocol.LANE_CONVERTER);
    }

    @Test
    void aReaderThatIsDownIsStillUnavailableNotATimeout() throws Exception {
        RemoteTextAcquirer acquirer = new RemoteTextAcquirer(readerAnswering(503), ReaderProtocol.MODE_ROUTED);

        Throwable thrown = catchThrowable(() -> acquirer.acquire(PDF, null));

        assertThat(thrown).isInstanceOf(StatementReaderUnavailableException.class);
        assertThat(new ExceptionClassifier().classify(thrown)).isEqualTo(ErrorCode.RetryPolicy.RETRY);
    }

    @Test
    void supportsAPdfWithTheBanksOwnLinesBeforeItsHeader() {
        RemoteTextAcquirer acquirer = new RemoteTextAcquirer(null, ReaderProtocol.MODE_ROUTED);

        assertThat(acquirer.supports("%%PUSHDATA: BANK\n%PDF-1.6".getBytes(java.nio.charset.StandardCharsets.US_ASCII))).isTrue();
        assertThat(acquirer.supports("not a pdf".getBytes(java.nio.charset.StandardCharsets.US_ASCII))).isFalse();
        assertThat(acquirer.supports(null)).isFalse();
    }
}
