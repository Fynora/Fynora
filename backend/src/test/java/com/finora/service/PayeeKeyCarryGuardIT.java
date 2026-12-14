package com.finora.service;

import com.finora.AbstractIntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.Map;
import java.util.TreeMap;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Payee joins design, section 9. A table that holds one customer's data under a payee key loses it
 * when a key rule changes, unless the sweep takes it to the new key: that is how a customer's "who is
 * this?" answers were left behind. A new such column fails here until it is carried, or listed with
 * the reason it need not be.
 *
 * <p>It finds columns by name, so a payee key under another name is only caught if it is added here.
 * Two such places exist, and {@code CounterpartyBackfillSweepIT} covers both: {@code
 * category_rules.payee_aliases} and {@code insight_acknowledgements.item_key}.
 */
class PayeeKeyCarryGuardIT extends AbstractIntegrationTest {

    private static final Map<String, String> KNOWN = new TreeMap<>(Map.ofEntries(
            Map.entry("sender_inflow_rules.counterparty_key", "carried: SenderInflowRuleRepository.carryToNewKey"),
            Map.entry("user_merchant_category_resolution.counterparty_key", "carried: UserMerchantCategoryResolutionRepository.carryToNewKey"),
            Map.entry("user_counterparty_answers.counterparty_key", "carried: PayeeKeyCarry.answer"),
            Map.entry("person_settings.person_key", "carried: PayeeKeyCarry.settings"),
            Map.entry("person_relationship_filings.person_key", "carried: PayeeKeyCarry.filingsOfPayment"),
            Map.entry("loan_entries.person_key", "carried: PayeeKeyCarry.loansOfPayment and theRestOnceEmpty"),
            Map.entry("split_rules.sender_key", "carried: PayeeKeyCarry.theRestOnceEmpty"),
            Map.entry("split_rules.bill_payee_key", "carried: PayeeKeyCarry.theRestOnceEmpty"),
            Map.entry("payee_joins.payee_key", "carried: PayeeKeyCarry.theRestOnceEmpty"),
            Map.entry("payee_joins.main_key", "carried: PayeeKeyCarry.theRestOnceEmpty"),
            Map.entry("payment_people.person_key", "carried: PayeeKeyCarry.theRestOnceEmpty"),
            Map.entry("split_parts.person_key", "carried: PayeeKeyCarry.theRestOnceEmpty"),
            Map.entry("split_repeat_parts.person_key", "carried: PayeeKeyCarry.theRestOnceEmpty"),
            Map.entry("split_repeats.bill_payee_key", "carried: PayeeKeyCarry.theRestOnceEmpty"),
            Map.entry("event_other_bills.payer_key", "carried: PayeeKeyCarry.theRestOnceEmpty"),
            Map.entry("event_other_bill_parts.person_key", "carried: PayeeKeyCarry.theRestOnceEmpty"),
            Map.entry("transactions.counterparty_key", "exempt: the row the sweep re-keys"),
            Map.entry("counterparty_category_observation.counterparty_key", "exempt: a vote in the corpus all customers share, under the key the bank's narration gave")));

    @Autowired private JdbcTemplate jdbc;

    @Test
    void everyPayeeKeyOfACustomerIsCarriedOrExempt() {
        var found = jdbc.queryForList("""
                SELECT c.table_name || '.' || c.column_name FROM information_schema.columns c
                WHERE c.table_schema = current_schema()
                  AND (c.column_name LIKE '%counterparty_key' OR c.column_name LIKE '%person_key'
                       OR c.column_name LIKE '%payee_key' OR c.column_name LIKE '%sender_key' OR c.column_name = 'main_key'
                       OR c.column_name LIKE '%payer_key')
                  AND EXISTS (SELECT 1 FROM information_schema.columns u
                              WHERE u.table_schema = c.table_schema AND u.table_name = c.table_name AND u.column_name = 'user_id')""",
                String.class);

        assertThat(found).as("a customer's data under a payee key: carry it in PayeeKeyCarry, or list it here with the reason")
                .containsExactlyInAnyOrderElementsOf(KNOWN.keySet());
    }
}
