package com.finora.reader;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.util.Map;

/**
 * The wire contract between the API and the statement reader service (FYN-04).
 *
 * <p>The reader turns untrusted PDF bytes into positioned text, and nothing else. It runs as a
 * separate Railway service with none of the API's secrets, so a PDF that defeats PDFBox or
 * Tesseract lands in a process that can reach no database, no key and no stored file. Both sides
 * live in this one codebase and ship in one image, so this class is the single definition of the
 * paths, headers and bodies they exchange.
 *
 * <h2>Requests</h2>
 *
 * Every request except {@link #HEALTH} carries {@code Authorization: Bearer <token>}. The PDF is the
 * raw request body. A password, when there is one, travels base64-encoded (UTF-8) in
 * {@link #PASSWORD_HEADER} so a password with any characters survives a header.
 *
 * <p>{@link #LANE_HEADER} says who is asking. The anonymous converter sends {@link #LANE_CONVERTER}
 * and gets its own read slots and its own, shorter deadline; everything else is the import lane.
 * Without that split, a visitor with no account holding both slots with slow files would leave
 * every customer's import waiting.
 *
 * <h2>Responses</h2>
 *
 * <ul>
 *   <li>200: the result as JSON ({@code AcquiredDocument}, an optional one, or {@link Inspection}).</li>
 *   <li>422: a refusal the import pipeline already knows, as {@link ErrorBody} with the
 *       {@code ErrorCode} name, so the API rethrows exactly the exception a local read would have
 *       thrown.</li>
 *   <li>401, 413, 503, 504, 500: not authorised, body too large, busy, past the reader's
 *       deadline, failed. None carries anything read from the document.</li>
 * </ul>
 */
public final class ReaderProtocol {

    private ReaderProtocol() {}

    public static final String HEALTH = "/health";
    /** Text from a PDF. {@code ?mode=routed} (native, then OCR when there is no text layer -- what
     *  imports use) or {@code ?mode=native} (text layer only -- what the converter uses). */
    public static final String READ = "/v1/read";
    /** The OCR second look a recognised document may get. JSON {@code null} when there is none. */
    public static final String SECOND_LOOK = "/v1/second-look";
    /** Whether the PDF needs a password, whether the given one opens it, and its page count. */
    public static final String INSPECT = "/v1/inspect";
    /** Phase 2. The PDF with its protection removed (password header required), as raw bytes. */
    public static final String UNLOCK = "/v1/unlock";
    /** Phase 2. The original view's page count, as a JSON number. */
    public static final String PAGES = "/v1/pages";
    /** Phase 2. One page of the original view as a PNG, raw bytes: {@code ?page=N}, 1-based. */
    public static final String RENDER = "/v1/render";

    public static final String MODE_ROUTED = "routed";
    public static final String MODE_NATIVE = "native";

    public static final String PASSWORD_HEADER = "X-Statement-Password-B64";

    public static final String LANE_HEADER = "X-Reader-Lane";
    /** The anonymous converter's lane. Absent or anything else: the import lane. */
    public static final String LANE_CONVERTER = "converter";
    /** Phase 2: the API's short "open and check" requests (inspect, unlock, pages, render). */
    public static final String LANE_CHECKS = "checks";

    /**
     * What {@link #INSPECT} reports. {@code opensWithPassword} is null when no password was given
     * or none is needed; {@code pageCount} is null when the document could not be opened (locked
     * without a working password, or {@code corrupt}).
     */
    public record Inspection(boolean needsPassword, Boolean opensWithPassword, Integer pageCount,
                             boolean corrupt) {}

    /** A 422 body. {@code code} is an {@code ErrorCode} name; {@code status} the HTTP status the
     *  refusal carried in-process, which is not always the code's default; {@code details} only ever
     *  holds what the refusal itself carried (counts and flags). */
    public record ErrorBody(String code, Integer status, String message, Map<String, Object> details) {}

    /** One configuration for both sides. Unknown fields are ignored so the two can be deployed a
     *  few minutes apart without a field added on one side breaking the other. */
    public static ObjectMapper mapper() {
        return new ObjectMapper().configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false);
    }
}
