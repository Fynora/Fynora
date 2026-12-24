package com.finora.observability;

import com.sun.net.httpserver.HttpServer;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.zip.GZIPInputStream;

/**
 * Stands in for Sentry on a loopback port and keeps every envelope it is sent, so a test can read
 * exactly what would have left the server, after every scrubber has run.
 */
final class FakeSentry implements AutoCloseable {

    private final HttpServer server;
    private final List<String> envelopes = new CopyOnWriteArrayList<>();

    FakeSentry() {
        try {
            server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        server.createContext("/", exchange -> {
            byte[] body = exchange.getRequestBody().readAllBytes();
            if ("gzip".equals(exchange.getRequestHeaders().getFirst("Content-Encoding"))) {
                body = new GZIPInputStream(new ByteArrayInputStream(body)).readAllBytes();
            }
            envelopes.add(new String(body, StandardCharsets.UTF_8));
            byte[] ok = "{}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, ok.length);
            exchange.getResponseBody().write(ok);
            exchange.close();
        });
        server.start();
    }

    String dsn() {
        return "http://testkey@127.0.0.1:" + server.getAddress().getPort() + "/1";
    }

    /** The error events received so far; sessions and client reports are left out. */
    List<String> events() {
        return envelopes.stream().filter(e -> e.contains("\"type\":\"event\"")).toList();
    }

    void clear() {
        envelopes.clear();
    }

    @Override
    public void close() {
        server.stop(0);
    }
}
