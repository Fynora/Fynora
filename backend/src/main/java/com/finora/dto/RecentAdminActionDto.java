package com.finora.dto;

import java.time.Instant;
import java.util.UUID;

/**
 * One line of the admin home's "recent admin actions": which staff member did what kind of thing,
 * and when. Deliberately no subject, entity id or details -- the home names no customer; the Audit
 * Log page has the rest.
 */
public record RecentAdminActionDto(UUID id, String actorName, String action, String entityType, Instant at) {
}
