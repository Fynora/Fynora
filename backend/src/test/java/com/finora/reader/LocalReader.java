package com.finora.reader;

import java.io.IOException;
import java.time.Duration;

/** A real {@link ReaderServer} on a free local port, and a {@link ReaderClient} pointed at it. */
public final class LocalReader implements AutoCloseable {

    public static final String TOKEN = "test-reader-token-for-unit-tests-only-aaaa";

    private final ReaderServer server;
    public final ReaderClient client;
    public final int port;

    private LocalReader(ReaderServer server, int port, long requestTimeoutSeconds) {
        this.server = server;
        this.port = port;
        this.client = new ReaderClient("http://127.0.0.1:" + port, TOKEN, 3, requestTimeoutSeconds);
    }

    /** The production readers, generous limits, a watchdog that does nothing. */
    public static LocalReader start() throws IOException {
        return start(ReaderServer.productionReaders(), 2, Duration.ofSeconds(120), Duration.ofSeconds(5), () -> {});
    }

    static LocalReader start(ReaderServer.Readers readers, int maxConcurrent, Duration deadline, Duration grace,
                             Runnable halt) throws IOException {
        return start(new ReaderServer.Settings(0, TOKEN, 11L * 1024 * 1024, maxConcurrent, deadline, grace),
                readers, halt);
    }

    static LocalReader start(ReaderServer.Settings settings, ReaderServer.Readers readers, Runnable halt)
            throws IOException {
        ReaderServer server = new ReaderServer(settings, readers, halt, java.net.InetAddress.getLoopbackAddress());
        int port = server.start();
        return new LocalReader(server, port, settings.deadline().toSeconds() + settings.grace().toSeconds() + 30);
    }

    ReaderServer server() {
        return server;
    }

    @Override
    public void close() {
        server.stop();
    }
}
