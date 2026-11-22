package com.finora.health;

import com.finora.config.ClientIpResolver;
import com.finora.config.ClientIpResolver.ForwardedShape;
import org.springframework.stereotype.Component;

/**
 * The shape alarm for client address resolution (audit I-02, 2026-11-22). Every per-address rate
 * limit, and the address on audit entries and device sessions, comes from ClientIpResolver, which
 * trusts the trailing X-Forwarded-For entries the proxy chain writes. That trust rests on Railway's
 * shape as measured on 2026-10-25 (two entries, a caller's own header replaced). This turns a change
 * in that shape into something an admin sees: DEGRADED, which the Operational Dashboard raises as
 * an alert, the moment one proxied request arrives with a different number of entries.
 *
 * <p>DEGRADED, not DOWN: nothing is broken outright, and most shape changes only make rate limits
 * coarser (see ClientIpResolver's class doc). One combination would let a caller choose its own
 * address, which is why this is worth an alert and a re-measurement rather than a log line nobody
 * reads.
 *
 * <p>Reports counts only. No address is held anywhere to report.
 */
@Component
public class ForwardedHeaderHealthProvider implements HealthProvider {

    private final ClientIpResolver clientIpResolver;

    public ForwardedHeaderHealthProvider(ClientIpResolver clientIpResolver) {
        this.clientIpResolver = clientIpResolver;
    }

    @Override
    public String name() {
        return "Client Address Headers";
    }

    @Override
    public String category() {
        return "Platform";
    }

    @Override
    public HealthCheckResult check() {
        ForwardedShape shape = clientIpResolver.forwardedShape();
        if (!shape.trusted()) {
            return HealthCheckResult.off("TRUST_PROXY_HEADERS is off -- X-Forwarded-For is not read, "
                    + "so every request is keyed on the connecting address");
        }
        String seen = shape.withHeader() + " request(s) with X-Forwarded-For and " + shape.withoutHeader()
                + " without since this instance started";
        if (shape.unexpected() > 0) {
            return HealthCheckResult.degraded(shape.unexpected() + " request(s) arrived with a different "
                    + "number of X-Forwarded-For entries than the " + shape.expectedEntries() + " expected "
                    + "(last: " + shape.lastUnexpectedEntries() + " entries, at " + shape.lastUnexpectedAt()
                    + "); " + seen + ". The proxy may have changed how it forwards. Re-measure before "
                    + "relying on per-address rate limits: docs/engineering/observability.md, client IP "
                    + "resolution");
        }
        if (shape.withHeader() == 0) {
            return HealthCheckResult.up("No request with X-Forwarded-For yet; " + seen);
        }
        return HealthCheckResult.up("Every request with X-Forwarded-For had the " + shape.expectedEntries()
                + " entries expected; " + seen);
    }
}
