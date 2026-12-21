package com.finora.testsupport;

import com.finora.repository.TransactionRepository;
import com.finora.service.CategorizationService;
import org.springframework.data.domain.Pageable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * What {@code CategorySuggestionSweepService} still has to examine, counted with the sweep's own
 * three discovery queries, unpaged -- so the count cannot drift from what the sweep reads. The three
 * sets do not overlap (the first is MERCHANT_DEFAULT / STRUCTURAL_P2P rows, the second expenses filed
 * by a keyword or learned step, the third money in filed by the learned step), so their sizes add.
 *
 * <p>For {@link SweepDrain}. A test that drains this sweep must reset both of its "phase drained"
 * flags, or the sweep skips a phase this count still includes.
 */
public final class CategorySuggestionCandidates {

    private CategorySuggestionCandidates() {
    }

    public static long count(TransactionRepository transactions) {
        return byPhase(transactions).values().stream().mapToLong(List::size).sum();
    }

    /** Whose rows are left in each phase -- the email names the test class that seeded them. */
    public static String describe(TransactionRepository transactions, JdbcTemplate jdbc) {
        StringBuilder out = new StringBuilder("Remaining category re-check candidates:\n");
        NamedParameterJdbcTemplate named = new NamedParameterJdbcTemplate(jdbc);
        byPhase(transactions).forEach((phase, ids) -> {
            out.append("  ").append(phase).append(": ").append(ids.size()).append('\n');
            if (ids.isEmpty()) return;
            named.queryForList("""
                    SELECT t.user_id, u.email, count(*) AS n
                    FROM transactions t LEFT JOIN users u ON u.id = t.user_id
                    WHERE t.id IN (:ids)
                    GROUP BY t.user_id, u.email ORDER BY n DESC LIMIT 20
                    """, Map.of("ids", ids.subList(0, Math.min(ids.size(), 1000))))
                    .forEach(row -> out.append("    ").append(row).append('\n'));
        });
        return out.toString();
    }

    private static Map<String, List<UUID>> byPhase(TransactionRepository transactions) {
        short version = CategorizationService.SUGGESTION_VERSION;
        Map<String, List<UUID>> phases = new LinkedHashMap<>();
        phases.put("waiting rows", transactions.findWaitingRowsBelowSuggestionVersion(version, Pageable.unpaged())
                .stream().map(TransactionRepository.CategorySuggestionRow::getId).toList());
        phases.put("keyword transfers naming a bank cred",
                transactions.findKeywordTransfersNamingABankCredBelowSuggestionVersion(version, Pageable.unpaged()));
        phases.put("person credits the learned step filed",
                transactions.findPersonCreditsTheLearnedStepFiledBelowSuggestionVersion(version, Pageable.unpaged()));
        return phases;
    }
}
