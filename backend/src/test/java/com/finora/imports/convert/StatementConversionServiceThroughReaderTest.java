package com.finora.imports.convert;

import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.product.ProductAttributeExtractor;
import com.finora.imports.pdf.PdfMetadataExtractor;
import com.finora.imports.pdf.PdfTableLocator;
import com.finora.imports.pdf.PdfTextExtractor;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
import com.finora.imports.product.ProductDiscovery;
import com.finora.reader.LocalReader;
import com.finora.reader.ReaderClient;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;

/**
 * FYN-04: every converter test in {@link StatementConversionServiceTest}, run again with the
 * reader service doing every PDF step (password check, page count, text). Same inputs, same
 * answers, is the claim; the inherited tests are the evidence. Plus what only this mode has: the
 * reader being down.
 */
class StatementConversionServiceThroughReaderTest extends StatementConversionServiceTest {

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
    StatementConversionService service(boolean enabled, long maxBytes, int maxConcurrent, long deadlineSeconds) {
        return serviceUsing(reader.client, enabled, maxBytes, maxConcurrent, deadlineSeconds);
    }

    private StatementConversionService serviceUsing(ReaderClient client, boolean enabled, long maxBytes,
                                                    int maxConcurrent, long deadlineSeconds) {
        return new StatementConversionService(enabled, maxBytes, 20, maxConcurrent, deadlineSeconds, turnstile(),
                limits, stats, scanGate, new PdfTextExtractor(), new PdfTableLocator(), new PdfMetadataExtractor(),
                ProductDiscovery.standard(), new ProductAttributeExtractor(), verifier(), client);
    }

    /** Nothing listening: the visitor is told "busy" and keeps the allowance. */
    @Test
    void whenTheReaderIsDownTheConverterSaysBusy_andGivesTheAllowanceBack() throws Exception {
        int closedPort;
        try (java.net.ServerSocket socket = new java.net.ServerSocket(0)) {
            closedPort = socket.getLocalPort();
        }
        ReaderClient down = new ReaderClient("http://127.0.0.1:" + closedPort, LocalReader.TOKEN, 1, 5);
        StatementConversionService service = serviceUsing(down, true, 5L * 1024 * 1024, 2, 60);

        ApiException refused = catchThrowableOfType(ApiException.class, () -> service.convert(
                request(PdfFixtureBuilder.buildChainedOldestFirstRunningBalanceSample(), null), "203.0.113.9"));

        assertThat(refused.getCode()).isEqualTo(ErrorCode.CONVERT_BUSY);
        verify(limits).giveBack(any());
    }

    /** A stand-in reader answering every request with {@code status}, recording each request's lane. */
    private static com.sun.net.httpserver.HttpServer fakeReader(int status, java.util.List<String> lanes)
            throws java.io.IOException {
        com.sun.net.httpserver.HttpServer server = com.sun.net.httpserver.HttpServer.create(
                new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            lanes.add(exchange.getRequestURI().getPath() + " lane="
                    + exchange.getRequestHeaders().getFirst(com.finora.reader.ReaderProtocol.LANE_HEADER));
            exchange.getRequestBody().readAllBytes();
            exchange.sendResponseHeaders(status, -1);
            exchange.close();
        });
        server.start();
        return server;
    }

    /**
     * A document that keeps the reader past its deadline can restart it, ending every read in flight,
     * customers' imports included. So it uses the visitor's allowance: "busy" would hand it back and
     * let them do it again for free.
     */
    @Test
    void anInspectionStoppedAtTheReadersDeadlineUsesTheAllowance() throws Exception {
        java.util.List<String> lanes = new java.util.concurrent.CopyOnWriteArrayList<>();
        com.sun.net.httpserver.HttpServer fake = fakeReader(504, lanes);
        try {
            ReaderClient client = new ReaderClient("http://127.0.0.1:" + fake.getAddress().getPort(),
                    LocalReader.TOKEN, 3, 10);
            StatementConversionService service = serviceUsing(client, true, 5L * 1024 * 1024, 2, 60);

            ApiException refused = catchThrowableOfType(ApiException.class, () -> service.convert(
                    request(PdfFixtureBuilder.buildChainedOldestFirstRunningBalanceSample(), null), "203.0.113.9"));

            assertThat(refused.getCode()).isEqualTo(ErrorCode.CONVERT_FAILED);
            org.mockito.Mockito.verify(limits, org.mockito.Mockito.never()).giveBack(any());
            assertThat(lanes).containsExactly("/v1/inspect lane=converter");
        } finally {
            fake.stop(0);
        }
    }

    /** Busy is not the visitor's doing: allowance back. */
    @Test
    void aBusyReaderIsBusy_andGivesTheAllowanceBack() throws Exception {
        java.util.List<String> lanes = new java.util.concurrent.CopyOnWriteArrayList<>();
        com.sun.net.httpserver.HttpServer fake = fakeReader(503, lanes);
        try {
            ReaderClient client = new ReaderClient("http://127.0.0.1:" + fake.getAddress().getPort(),
                    LocalReader.TOKEN, 3, 10);
            StatementConversionService service = serviceUsing(client, true, 5L * 1024 * 1024, 2, 60);

            ApiException refused = catchThrowableOfType(ApiException.class, () -> service.convert(
                    request(PdfFixtureBuilder.buildChainedOldestFirstRunningBalanceSample(), null), "203.0.113.9"));

            assertThat(refused.getCode()).isEqualTo(ErrorCode.CONVERT_BUSY);
            verify(limits).giveBack(any());
        } finally {
            fake.stop(0);
        }
    }

    /** Every read the converter makes goes in the converter's lane, the text read included. */
    @Test
    void theConvertersTextReadUsesTheConverterLane() throws Exception {
        java.util.List<String> lanes = new java.util.concurrent.CopyOnWriteArrayList<>();
        com.sun.net.httpserver.HttpServer fake = com.sun.net.httpserver.HttpServer.create(
                new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        fake.createContext("/", exchange -> {
            lanes.add(exchange.getRequestURI().getPath() + " lane="
                    + exchange.getRequestHeaders().getFirst(com.finora.reader.ReaderProtocol.LANE_HEADER));
            exchange.getRequestBody().readAllBytes();
            byte[] body = exchange.getRequestURI().getPath().equals(com.finora.reader.ReaderProtocol.INSPECT)
                    ? "{\"needsPassword\":false,\"opensWithPassword\":null,\"pageCount\":1,\"corrupt\":false}".getBytes()
                    : "{\"runs\":[],\"source\":\"NATIVE_PDF\"}".getBytes();
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        fake.start();
        try {
            ReaderClient client = new ReaderClient("http://127.0.0.1:" + fake.getAddress().getPort(),
                    LocalReader.TOKEN, 3, 10);
            StatementConversionService service = serviceUsing(client, true, 5L * 1024 * 1024, 2, 60);
            catchThrowableOfType(ApiException.class, () -> service.convert(
                    request(PdfFixtureBuilder.buildChainedOldestFirstRunningBalanceSample(), null), "203.0.113.9"));

            assertThat(lanes).containsExactly("/v1/inspect lane=converter", "/v1/read lane=converter");
        } finally {
            fake.stop(0);
        }
    }
}
