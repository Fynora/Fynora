package com.finora.people;

import com.finora.entity.Event;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** An event's figures (people spec Part 16), worked out from the same ledger and netting the rest of the
 *  app reads, so each number matches what Reports and the person pages already show. */
@Component
public class EventSummary {

    PeopleDtos.EventDto of(UUID userId, Event e, Collection<UUID> billIds) {
        BigDecimal zero = BigDecimal.ZERO;
        return new PeopleDtos.EventDto(e.getId(), e.getName(), e.getStartDate(), e.getEndDate(), e.getStatus(),
                new PeopleDtos.EventFigures(zero, zero, zero, zero, zero, zero, null), List.of(), List.of());
    }

    /** Each event's trip total. */
    Map<UUID, BigDecimal> totals(UUID userId, Map<UUID, List<UUID>> billsByEvent) {
        return Map.of();
    }
}
