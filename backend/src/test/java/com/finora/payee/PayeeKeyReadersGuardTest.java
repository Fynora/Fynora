package com.finora.payee;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Payee joins design, section 6. Every class that reads a payee key is placed on one side here: it
 * maps keys through {@code PayeeJoins} (a per-customer reader), it must keep the key the bank printed
 * (the tables every customer shares, and the writers of keys). A new reader fails this test until
 * it is placed, so no screen silently goes on showing a joined payee as two.
 */
class PayeeKeyReadersGuardTest {

    private static final Path MAIN = Path.of("src/main/java/com/finora");

    private static final Pattern READS_A_KEY = Pattern.compile(
            "getCounterpartyKey\\(|ounterpartyKey[A-Z(]|ByUserIdAndCounterpartyKey|getPersonKey\\(|getSenderKey\\(|getBillPayeeKey\\(");

    enum Side { MAPS, BANK_KEY }

    private static final Map<String, Side> PLACED = new TreeMap<>(Map.ofEntries(
            // Per customer, mapped now.
            Map.entry("payee/PayeeJoinService.java", Side.MAPS),
            Map.entry("people/PeopleLedger.java", Side.MAPS),
            Map.entry("people/PeopleLedgerService.java", Side.MAPS),
            Map.entry("people/PeopleService.java", Side.MAPS),
            Map.entry("people/PeopleSuggestions.java", Side.MAPS),
            Map.entry("people/BillSplitService.java", Side.MAPS),
            // People Part 7c: matches a bill through the joins, and saves each part under its main key.
            Map.entry("people/SplitRepeatService.java", Side.MAPS),
            Map.entry("people/PersonNames.java", Side.MAPS),
            // People spec Part 5: a payment's person, through the joins and the "whose payment" answers.
            Map.entry("people/PersonKeys.java", Side.MAPS),
            // Relationship tags: a joined person is filed, tagged and put back as one.
            Map.entry("people/PersonRelationshipFilingService.java", Side.MAPS),
            Map.entry("people/PersonServiceTags.java", Side.MAPS),
            // People Part 14: a "whose payment" answer's person, named in With people through the joins.
            Map.entry("people/ReportRows.java", Side.MAPS),
            // People Part 15: money in from a rule's person, under any joined spelling (PayeeJoins.same).
            Map.entry("people/UploadNews.java", Side.MAPS),
            // People Part 16: an event's people, each part's and lent payment's key taken to its main key (ledger.personOf).
            Map.entry("people/EventSummary.java", Side.MAPS),
            Map.entry("transactions/TransactionExplanationService.java", Side.MAPS),
            Map.entry("service/RecurringService.java", Side.MAPS),
            // A sender with both waiting and counted money, under any joined spelling.
            Map.entry("service/MoneyFlowBuilder.java", Side.MAPS),
            // Read a name through PersonNames.namesFor, which gives every spelling the joined name.
            Map.entry("service/InsightsService.java", Side.BANK_KEY),
            Map.entry("service/ReportService.java", Side.BANK_KEY),
            Map.entry("service/InsightsPageMath.java", Side.BANK_KEY),
            Map.entry("service/InsightFindings.java", Side.BANK_KEY),
            // Shared by every customer: a join must never reach them (SharedTablesNeverSeeJoinsTest).
            Map.entry("service/SharedCorpusService.java", Side.BANK_KEY),
            Map.entry("service/SharedCorpusRetentionSweepService.java", Side.BANK_KEY),
            Map.entry("service/MerchantUnderstandingService.java", Side.BANK_KEY),
            Map.entry("entity/CounterpartyCategoryObservation.java", Side.BANK_KEY),
            Map.entry("entity/MerchantUnderstanding.java", Side.BANK_KEY),
            Map.entry("entity/SharedMerchantCategory.java", Side.BANK_KEY),
            Map.entry("entity/SharedMerchantCategoryAiSuggestion.java", Side.BANK_KEY),
            Map.entry("repository/CounterpartyCategoryObservationRepository.java", Side.BANK_KEY),
            Map.entry("repository/MerchantUnderstandingRepository.java", Side.BANK_KEY),
            Map.entry("repository/SharedMerchantCategoryAiSuggestionRepository.java", Side.BANK_KEY),
            Map.entry("repository/SharedMerchantCategoryRepository.java", Side.BANK_KEY),
            // Where keys are written, stored or exported as they are: each row keeps its own key.
            Map.entry("entity/Transaction.java", Side.BANK_KEY),
            // Only asks whether the payment's own key names one payee ("Whose payment is this?" can be
            // offered); a join links clear keys only, so it never changes that answer.
            Map.entry("transactions/TransactionDto.java", Side.BANK_KEY),
            // Only asks whether the sender's own key names one payee, so a gateway is not read as a shop;
            // a join links clear keys only, so it never changes that answer.
            Map.entry("service/RefundEvidence.java", Side.BANK_KEY),
            Map.entry("entity/LoanEntry.java", Side.BANK_KEY),
            Map.entry("entity/PaymentPerson.java", Side.BANK_KEY),
            Map.entry("entity/PersonSetting.java", Side.BANK_KEY),
            Map.entry("entity/SenderInflowRule.java", Side.BANK_KEY),
            Map.entry("entity/SplitRule.java", Side.BANK_KEY),
            Map.entry("entity/SplitPart.java", Side.BANK_KEY),
            Map.entry("entity/EventOtherBillPart.java", Side.BANK_KEY),
            Map.entry("entity/SplitRepeat.java", Side.BANK_KEY),
            Map.entry("entity/SplitRepeatPart.java", Side.BANK_KEY),
            Map.entry("entity/UserCounterpartyAnswer.java", Side.BANK_KEY),
            Map.entry("entity/UserMerchantCategoryResolution.java", Side.BANK_KEY),
            Map.entry("repository/SenderInflowRuleRepository.java", Side.BANK_KEY),
            Map.entry("repository/TransactionRepository.java", Side.BANK_KEY),
            Map.entry("repository/UserCounterpartyAnswerRepository.java", Side.BANK_KEY),
            Map.entry("repository/UserMerchantCategoryResolutionRepository.java", Side.BANK_KEY),
            Map.entry("dto/DataExportDto.java", Side.BANK_KEY),
            Map.entry("service/DataExportService.java", Side.BANK_KEY),
            Map.entry("people/PeopleData.java", Side.BANK_KEY),
            Map.entry("service/CounterpartyBackfillSweepService.java", Side.BANK_KEY),
            // A saved recurring answer keeps its own names and ids for its payee (design, section 2).
            Map.entry("service/RecurringAnswerService.java", Side.BANK_KEY),
            Map.entry("aisort/AiSortRunner.java", Side.MAPS),
            Map.entry("aisort/AiSortService.java", Side.MAPS),
            Map.entry("inflow/InflowKindService.java", Side.MAPS),
            Map.entry("inflow/InflowReviewService.java", Side.MAPS),
            Map.entry("service/AiInsightRowSheetBuilder.java", Side.MAPS),
            Map.entry("service/CategorySuggestionSweepService.java", Side.MAPS),
            Map.entry("service/InflowChoiceService.java", Side.MAPS),
            Map.entry("service/TransactionGroupingService.java", Side.MAPS),
            Map.entry("service/UserMerchantCategoryResolutionService.java", Side.MAPS),
            Map.entry("transactions/CounterpartyAnswerService.java", Side.MAPS),
            Map.entry("transactions/QuickSortService.java", Side.MAPS),
            Map.entry("transactions/TransactionService.java", Side.MAPS),
            Map.entry("transactions/UnknownPayees.java", Side.MAPS),
            Map.entry("util/CounterpartyAnswers.java", Side.MAPS),
            // Pass a payment's own key on: the per-customer saved category is mapped inside
            // UserMerchantCategoryResolutionService, and the shared corpus and AI get the bank's key.
            Map.entry("imports/ImportService.java", Side.BANK_KEY),
            Map.entry("service/CategorizationService.java", Side.BANK_KEY),
            // Reads the sender's kind through InflowChoiceService's map, which holds every spelling.
            Map.entry("service/InflowChoices.java", Side.BANK_KEY)));

    private static TreeSet<String> readers() throws IOException {
        TreeSet<String> found = new TreeSet<>();
        try (Stream<Path> files = Files.walk(MAIN)) {
            for (Path p : files.filter(f -> f.toString().endsWith(".java")).toList()) {
                if (READS_A_KEY.matcher(Files.readString(p)).find()) found.add(MAIN.relativize(p).toString().replace('\\', '/'));
            }
        }
        return found;
    }

    @Test
    void everyPayeeKeyReaderIsPlaced() throws IOException {
        TreeSet<String> unplaced = readers();
        unplaced.removeAll(PLACED.keySet());
        assertThat(unplaced).as("a class reads a payee key: map it through PayeeJoins, or place it here with the reason").isEmpty();
    }

    @Test
    void placedClassesStillReadAKey() throws IOException {
        TreeSet<String> stale = new TreeSet<>(PLACED.keySet());
        stale.removeAll(readers());
        assertThat(stale).as("no longer reads a payee key: take it off the list").isEmpty();
    }

    @Test
    void aClassThatMapsMentionsTheJoins() throws IOException {
        TreeSet<String> notMapping = new TreeSet<>();
        for (var e : PLACED.entrySet()) {
            if (e.getValue() != Side.MAPS) continue;
            String source = Files.readString(MAIN.resolve(e.getKey()));
            if (!source.contains("PayeeJoins") && !source.contains("PayeeJoinReader") && !source.contains("personOf(")) {
                notMapping.add(e.getKey());
            }
        }
        assertThat(notMapping).isEmpty();
    }

    /** The tables every customer shares never read a join: one customer's would reach the others. */
    @Test
    void sharedTablesNeverSeeJoins() throws IOException {
        TreeSet<String> leaking = new TreeSet<>();
        for (String f : new String[] {"service/SharedCorpusService.java", "service/SharedCorpusRetentionSweepService.java",
                "service/MerchantUnderstandingService.java", "repository/CounterpartyCategoryObservationRepository.java",
                "repository/MerchantUnderstandingRepository.java", "repository/SharedMerchantCategoryAiSuggestionRepository.java",
                "repository/SharedMerchantCategoryRepository.java"}) {
            if (Files.readString(MAIN.resolve(f)).contains("PayeeJoin")) leaking.add(f);
        }
        assertThat(leaking).isEmpty();
    }
}
