package com.finora.service;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Every table that points at a user is accounted for when an account is deleted (security review
 * FYN-21).
 *
 * <p>Deleting an account makes the user row anonymous; it does not delete it. So the database's
 * "delete with the user" rule never runs, and a table is cleared only if {@code
 * AccountPurgeSweepService} has a line for it. A new table without that line used to pass every
 * test and keep a deleted customer's rows. ({@code UserForeignKeyDeleteRuleIT} checks the database
 * rule, which the purge does not use.) This found one: {@code v118_dropped_budgets}.
 *
 * <p>How it works. The schema is read from the running database: every column with a foreign key
 * to {@code users}, and every id column with a user-like name and no foreign key. Then a real
 * purge is run for a new, empty account while every SQL statement it issues is recorded. A table
 * passes when:
 * <ul>
 *   <li>the purge reads, updates or deletes from it; or</li>
 *   <li>it is listed in {@link #CLEARED_WITH_ITS_PARENT}, and the database confirms a not-null
 *       {@code ON DELETE CASCADE} foreign key to that parent, which itself passes; or</li>
 *   <li>it is listed in {@link #KEPT_ON_PURPOSE} with the reason.</li>
 * </ul>
 * Anything else fails, and so does a list entry that is no longer needed.
 *
 * <p>What this does not prove: that the rows are gone. The account here has no data, so a purge
 * line that only reads a table passes. Row-level proof is {@code AccountPurgeSweepServiceIT}'s job;
 * add a case there for a new table. It also does not see a table that holds customer content with
 * no user column of its own.
 */
class AccountDeletionTableCoverageIT extends AbstractIntegrationTest {

    /** Child table to the parent whose deletion removes its rows. Checked against the database. */
    private static final Map<String, String> CLEARED_WITH_ITS_PARENT = Map.of(
            "held_statements", "import_jobs",
            "held_statement_events", "held_statements",
            "layout_upload_blanked_copies", "import_jobs",
            "statement_original_views", "import_jobs",
            "person_relationship_filings", "transactions",
            "support_ticket_internal_notes", "support_tickets");

    private static final String STAFF = "names the staff member who acted, never a customer; "
            + "staff accounts are not deleted (AdminUserService.purge refuses them)";

    /** Tables the purge leaves alone on purpose, each with why. Keep this short. */
    private static final Map<String, String> KEPT_ON_PURPOSE = Map.ofEntries(
            Map.entry("audit_logs", "the audit trail outlives the account; the id it holds leads only to an anonymous row"),
            Map.entry("user_terms_acceptances", "evidence of what was agreed to and when (V302)"),
            Map.entry("notification_preference_history", "evidence of consent to offers and news (V306)"),
            Map.entry("gmail_oauth_states", "expires in minutes and is removed by GmailConnectionService.sweepExpiredStates"),
            Map.entry("admin_mfa_challenges", "staff accounts only; " + STAFF),
            Map.entry("admin_mfa_recovery_codes", "staff accounts only; " + STAFF),
            Map.entry("admin_totp_credentials", "staff accounts only; " + STAFF),
            Map.entry("activation_release_markers", STAFF),
            Map.entry("app_icon_schedule", STAFF),
            Map.entry("gmail_trusted_sender_domains", STAFF),
            Map.entry("merchant_templates", STAFF),
            Map.entry("push_campaigns", STAFF),
            Map.entry("push_campaign_runs", STAFF),
            Map.entry("push_campaign_settings", STAFF));

    private static final Pattern TABLE_IN_STATEMENT = Pattern.compile("\\b(?:from|join|update)\\s+([a-z0-9_]+)");

    @Autowired private JdbcTemplate jdbc;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountPurgeSweepService purge;

    @Test
    void everyTableThatPointsAtAUserIsAccountedFor() {
        Set<String> pointingAtAUser = tablesPointingAtAUser();
        Set<String> usedByThePurge = tablesThePurgeUses();

        List<String> problems = new ArrayList<>();
        for (String table : pointingAtAUser) {
            boolean used = usedByThePurge.contains(table);
            boolean withParent = CLEARED_WITH_ITS_PARENT.containsKey(table);
            boolean kept = KEPT_ON_PURPOSE.containsKey(table);
            if (!used && !withParent && !kept) {
                problems.add(table + ": holds a user id, and deleting an account does nothing to it. Add a line to "
                        + "AccountPurgeSweepService and a row-level case to AccountPurgeSweepServiceIT; or, if it is "
                        + "meant to stay, list it in KEPT_ON_PURPOSE with the reason");
            }
            if (used && (withParent || kept)) {
                problems.add(table + ": the purge now handles it directly; remove it from the list in this test");
            }
            if (withParent && kept) {
                problems.add(table + ": listed twice in this test");
            }
        }
        for (Map.Entry<String, String> entry : CLEARED_WITH_ITS_PARENT.entrySet()) {
            String child = entry.getKey();
            String parent = entry.getValue();
            if (!pointingAtAUser.contains(child)) {
                problems.add(child + ": listed as cleared with its parent, but it no longer holds a user id");
                continue;
            }
            if (!cascadesFrom(child, parent)) {
                problems.add(child + ": no not-null ON DELETE CASCADE foreign key to " + parent);
            }
            if (!usedByThePurge.contains(parent) && !CLEARED_WITH_ITS_PARENT.containsKey(parent)) {
                problems.add(child + ": its parent " + parent + " is not touched by the purge");
            }
        }
        for (String table : KEPT_ON_PURPOSE.keySet()) {
            if (!pointingAtAUser.contains(table)) {
                problems.add(table + ": listed as kept on purpose, but it no longer holds a user id");
            }
        }

        assertThat(problems).as("tables holding a user id, against what deleting an account does").isEmpty();
    }

    /** The one this test found. Its migration counted on a cascade from the user row. */
    @Test
    void deletingAnAccount_removesItsRowsFromTheTwoTablesWithNoRepository() {
        UUID userId = newAccountAwaitingDeletion();
        jdbc.update("INSERT INTO v118_dropped_budgets (budget_id, user_id, monthly_limit, dropped_at) VALUES (?, ?, ?, now())",
                UUID.randomUUID(), userId, new java.math.BigDecimal("1500.00"));
        jdbc.update("INSERT INTO custom_push_daily_cap (user_id, day_ist, slot, campaign_id) VALUES (?, ?, 1, ?)",
                userId, LocalDate.now(), UUID.randomUUID());
        UUID someoneElse = newAccountAwaitingDeletion();
        jdbc.update("INSERT INTO custom_push_daily_cap (user_id, day_ist, slot, campaign_id) VALUES (?, ?, 1, ?)",
                someoneElse, LocalDate.now(), UUID.randomUUID());

        assertThat(purge.purgeOne(userId, userId)).isTrue();

        assertThat(rows("v118_dropped_budgets", userId)).isZero();
        assertThat(rows("custom_push_daily_cap", userId)).isZero();
        assertThat(rows("custom_push_daily_cap", someoneElse)).as("another account's rows stay").isEqualTo(1);
    }

    private int rows(String table, UUID userId) {
        return jdbc.queryForObject("SELECT count(*) FROM " + table + " WHERE user_id = ?", Integer.class, userId);
    }

    private UUID newAccountAwaitingDeletion() {
        User user = new User();
        user.setEmail("deletion-coverage-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Deletion Coverage Test User");
        user.setStatus(User.STATUS_PENDING_DELETION);
        user.setDeletionRequestedAt(Instant.now());
        return userRepository.save(user).getId();
    }

    /** Foreign keys to users, plus id columns named like a user reference that have no foreign key. */
    private Set<String> tablesPointingAtAUser() {
        Set<String> tables = new TreeSet<>(jdbc.queryForList("""
                select distinct c.conrelid::regclass::text
                  from pg_constraint c
                 where c.contype = 'f' and c.connamespace = 'public'::regnamespace
                   and c.confrelid = 'public.users'::regclass
                """, String.class));
        tables.addAll(jdbc.queryForList("""
                select distinct col.table_name::text
                  from information_schema.columns col
                 where col.table_schema = 'public' and col.data_type = 'uuid'
                   and (col.column_name like '%user%' or col.column_name like '%admin%'
                        or col.column_name like '%actor%' or col.column_name like '%owner%'
                        or col.column_name like '%\\_by' or col.column_name like '%\\_by\\_id')
                   and not exists (
                        select 1 from pg_constraint c
                          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
                         where c.contype = 'f'
                           and c.conrelid = ('public.' || quote_ident(col.table_name))::regclass
                           and a.attname = col.column_name)
                """, String.class));
        tables.remove("users");
        return tables;
    }

    private boolean cascadesFrom(String child, String parent) {
        Integer found = jdbc.queryForObject("""
                select count(*)
                  from pg_constraint c
                  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
                 where c.contype = 'f' and c.confdeltype = 'c' and a.attnotnull
                   and c.conrelid = ('public.' || quote_ident(?))::regclass
                   and c.confrelid = ('public.' || quote_ident(?))::regclass
                """, Integer.class, child, parent);
        return found != null && found > 0;
    }

    /** Runs a real purge of a new, empty account and returns every table its statements name. Only
     *  this thread's statements count, so a background job running at the same moment cannot vouch
     *  for a table. */
    private Set<String> tablesThePurgeUses() {
        UUID userId = newAccountAwaitingDeletion();
        String thread = Thread.currentThread().getName();
        ListAppender<ILoggingEvent> recorded = new ListAppender<>();
        recorded.start();
        Map<Logger, Level> before = new java.util.LinkedHashMap<>();
        for (String name : List.of("org.hibernate.SQL", "org.springframework.jdbc.core.JdbcTemplate")) {
            Logger logger = (Logger) LoggerFactory.getLogger(name);
            before.put(logger, logger.getLevel());
            logger.setLevel(Level.DEBUG);
            logger.addAppender(recorded);
        }
        try {
            assertThat(purge.purgeOne(userId, userId)).as("the purge ran").isTrue();
        } finally {
            before.forEach((logger, level) -> {
                logger.setLevel(level);
                logger.detachAppender(recorded);
            });
        }

        Map<String, Integer> used = new TreeMap<>();
        for (ILoggingEvent event : new ArrayList<>(recorded.list)) {
            if (!thread.equals(event.getThreadName())) continue;
            Matcher matcher = TABLE_IN_STATEMENT.matcher(event.getFormattedMessage().toLowerCase(java.util.Locale.ROOT));
            while (matcher.find()) used.merge(matcher.group(1), 1, Integer::sum);
        }
        assertThat(used).as("statements were recorded; without them every table would look untouched")
                .containsKeys("users", "transactions");
        return used.keySet();
    }
}
