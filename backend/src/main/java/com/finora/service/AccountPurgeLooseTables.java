package com.finora.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.UUID;

/**
 * Tables that hold a customer's id but have no entity and no repository, cleared when the account
 * is deleted (security review FYN-21).
 *
 * <p>The first two were written on the understanding that the database would clear them when the user row
 * went. The purge makes the user row anonymous and never deletes it, so that never happens:
 * <ul>
 *   <li>{@code v118_dropped_budgets} (V118) keeps the monthly limits that migration dropped, with
 *       the customer's id beside each one. Its own comment relies on {@code ON DELETE CASCADE}.</li>
 *   <li>{@code custom_push_daily_cap} (V261) records which day a customer was sent a campaign
 *       push. It has no foreign key at all; rows otherwise go only when they age out.</li>
 *   <li>{@code transaction_category_undo} (V399) keeps a payment's category from before its last
 *       "Only this one" change. Its rows also go with the payments, or within a day.</li>
 * </ul>
 */
@Component
public class AccountPurgeLooseTables {

    private final JdbcTemplate jdbc;

    public AccountPurgeLooseTables(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Safe to repeat: a second call finds nothing to delete. */
    public void forgetUser(UUID userId) {
        jdbc.update("DELETE FROM v118_dropped_budgets WHERE user_id = ?", userId);
        jdbc.update("DELETE FROM custom_push_daily_cap WHERE user_id = ?", userId);
        jdbc.update("DELETE FROM transaction_category_undo WHERE user_id = ?", userId);
    }
}
