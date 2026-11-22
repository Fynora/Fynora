package com.finora.service;

/**
 * Which customer accounts look like the ones Google and Apple create when they review the app.
 *
 * <p>Sid, 2026-11-22: sending the app for store review creates accounts automatically. A read-only
 * production check that day found every one signed in with Google, with an address of letters, a
 * dot and five digits at gmail.com, never verified a phone and never imported. They inflate every
 * admin count that does not skip internal accounts.
 *
 * <p>The shape alone is not proof -- a real customer can have that kind of address -- so this rule
 * only suggests. A person confirms on the Users page and the existing internal flag does the rest
 * (spec: docs/superpowers/specs/2026-11-22-admin-dashboard-redesign-design.md, "Store-review robot
 * accounts", option A). An account that later verifies a phone or imports drops out on its own.
 * Any upload attempt counts -- a finished import (deleted ones too), an import job, or a parse
 * attempt: an account that ever tried to import is a person, and a first statement that is held or
 * failed leaves no import row yet.
 *
 * <p>{@link #PREDICATE} is SQL over a {@code users} row aliased {@code u}. The overview count, the
 * Users-list filter and the bulk mark-internal re-check all use it, so they never disagree.
 */
public final class StoreReviewRobotRule {

    public static final String PREDICATE = DashboardCustomerCounts.CUSTOMER
            + " AND u.sign_in_method = 'GOOGLE'"
            + " AND u.phone_verified = false"
            + " AND NOT EXISTS (SELECT 1 FROM statement_imports si WHERE si.user_id = u.id)"
            + " AND NOT EXISTS (SELECT 1 FROM import_jobs ij WHERE ij.user_id = u.id)"
            + " AND NOT EXISTS (SELECT 1 FROM statement_analysis_sessions sa WHERE sa.user_id = u.id)"
            + " AND u.email ~* '^[a-z]+\\.[0-9]{5}@gmail\\.com$'";

    private StoreReviewRobotRule() {
    }
}
