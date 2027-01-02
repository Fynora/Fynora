package com.finora.transactions;

import com.finora.entity.Category;
import com.finora.entity.CategoryRule;
import com.finora.entity.Merchant;
import com.finora.entity.Transaction;
import com.finora.repository.CategoryRepository;
import com.finora.repository.CategoryRuleRepository;
import com.finora.repository.MerchantRepository;
import com.finora.repository.TransactionRepository;
import com.finora.security.OwnershipGuard;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.UUID;

/**
 * "Why this category?" — a small, deliberately separate service rather than a new dependency on
 * {@link TransactionService} (already 10 collaborators), the same reasoning {@code
 * GmailReviewService}'s own class doc gives for staying out of {@code ImportService}: this is a
 * thin, presentation-only read over data another pipeline already wrote, not a new decision.
 *
 * <p>Every category decision this codebase makes already records which of nine paths it came
 * from ({@link Transaction.DecisionSource}, set by {@code CategorizationService.suggest}) and,
 * where relevant, which {@link CategoryRule} matched. Nothing here computes a new answer — it
 * reads the one already on the row and renders it in English.
 */
@Service
public class TransactionExplanationService {

    private final TransactionRepository transactionRepository;
    private final CategoryRuleRepository categoryRuleRepository;
    private final MerchantRepository merchantRepository;
    private final CategoryRepository categoryRepository;
    private final com.finora.people.PersonServiceTags personServiceTags;
    private final com.finora.repository.PersonRelationshipFilingRepository tagFilings;
    private final RefundViewService refundViews;

    public TransactionExplanationService(TransactionRepository transactionRepository,
                                          CategoryRuleRepository categoryRuleRepository,
                                          MerchantRepository merchantRepository,
                                          CategoryRepository categoryRepository,
                                          com.finora.people.PersonServiceTags personServiceTags,
                                          com.finora.repository.PersonRelationshipFilingRepository tagFilings,
                                          RefundViewService refundViews) {
        this.refundViews = refundViews;
        this.tagFilings = tagFilings;
        this.transactionRepository = transactionRepository;
        this.categoryRuleRepository = categoryRuleRepository;
        this.merchantRepository = merchantRepository;
        this.categoryRepository = categoryRepository;
        this.personServiceTags = personServiceTags;
    }

    public TransactionExplanationDto explain(UUID userId, UUID transactionId) {
        Transaction t = OwnershipGuard.requireOwned(
                transactionRepository.findById(transactionId), Transaction::getUserId, userId, "Transaction");
        TransactionExplanationDto.ReconciliationExplanationDto reconciliation = reconciliationExplanationFor(t);
        RefundViewDto refund = refundViews.viewOf(t, reconciliation == null ? null : reconciliation.summary());
        if (reconciliation != null && refund != null && refund.purchase() != null) {
            // In the summary as well as in the refund itself: phone apps already installed show only this text.
            reconciliation = new TransactionExplanationDto.ReconciliationExplanationDto(reconciliation.status(),
                    reconciliation.matchedTransactionId(), refundFor(refund.purchase(), t.getTxnDate()), reconciliation.evidence());
        }
        return categoryExplanation(userId, t, reconciliation).withRefund(refund);
    }

    /** "Refund for Exampletrip, 11 Oct", with the year only when it is not the refund's own. */
    private static String refundFor(RefundViewDto.Purchase purchase, java.time.LocalDate refunded) {
        String pattern = purchase.date().getYear() == refunded.getYear() ? "d MMM" : "d MMM yyyy";
        return "Refund for " + purchase.label() + ", " + purchase.date().format(
                java.time.format.DateTimeFormatter.ofPattern(pattern, java.util.Locale.ENGLISH));
    }

    private TransactionExplanationDto categoryExplanation(UUID userId, Transaction t,
            TransactionExplanationDto.ReconciliationExplanationDto reconciliation) {
        Integer confidence = t.getDecisionConfidence();
        return switch (t.getDecisionSource()) {
            case MANUAL -> filedByTagSave(userId, t, confidence, reconciliation).orElseGet(() -> new TransactionExplanationDto(
                    "MANUAL", "You set this category yourself.", List.of(), confidence, reconciliation));
            case USER_RULE -> ruleExplanation(t, "USER_RULE",
                    "Matched a rule you created.", confidence, reconciliation);
            case GLOBAL_RULE -> ruleExplanation(t, "GLOBAL_RULE",
                    "Matched one of Fynora's built-in rules.", confidence, reconciliation);
            // No merchant: a line that names nobody, filed as the person filed the same line before
            // (NarrationCategoryMemory). "That merchant" would name something the row does not have.
            case LEARNED_PATTERN -> filedByServiceTag(userId, t, confidence, reconciliation).orElseGet(() -> t.getMerchantId() == null
                    ? new TransactionExplanationDto(
                            "LEARNED_PATTERN",
                            "Categorized the way you categorized this same line before.",
                            List.of("This line names no shop or person, so Fynora remembers your choice for this exact line."),
                            confidence, reconciliation)
                    : new TransactionExplanationDto(
                            "LEARNED_PATTERN",
                            "Categorized based on how you've categorized " + merchantPhrase(t) + " before.",
                            List.of("Every time you confirm or correct a category, Fynora remembers it for that merchant."),
                            confidence, reconciliation));
            case KEYWORD_MATCH -> new TransactionExplanationDto(
                    "KEYWORD_MATCH",
                    "Matched a keyword Fynora recognizes in the description.",
                    List.of(), confidence, reconciliation);
            case STRUCTURAL_P2P -> new TransactionExplanationDto(
                    "STRUCTURAL_P2P",
                    // Direction-neutral on purpose: the detector matches narration shape and
                    // never inspects txn_type, so roughly a quarter of these rows are money
                    // RECEIVED. "payment to a person" was wrong for those. The panel states only
                    // what was established -- a person on the other side -- and leaves direction to
                    // the amount already on the row. See CategorizationService.P2P_CATEGORY.
                    "Recognized as a transfer involving a person, from the wording of the description.",
                    // Deliberately NOT "no merchant was involved": every transaction carries a
                    // merchantId (ImportService sets it unconditionally, and suggest() returns
                    // one), so the ledger shows a merchant on this very row -- a panel denying it
                    // would contradict the screen it sits on. What is actually true is that no
                    // rule, learned pattern, or keyword matched, and the description's SHAPE was
                    // the remaining signal.
                    List.of("No rule, learned pattern, or keyword matched — the description's "
                            + "structure was the signal.",
                            "If this isn't right, correcting it teaches Fynora for next time."),
                    confidence, reconciliation);
            case FILE_PROVIDED -> new TransactionExplanationDto(
                    "FILE_PROVIDED",
                    "The imported file specified this category directly.",
                    List.of(), confidence, reconciliation);
            case SHARED_CORPUS -> new TransactionExplanationDto(
                    "SHARED_CORPUS",
                    "Multiple other Fynora users have independently categorized this merchant the same way.",
                    List.of("No rule, learned pattern, or keyword matched for you specifically.",
                            "If this isn't right, correcting it teaches Fynora for next time."),
                    confidence, reconciliation);
            case AI_FALLBACK -> new TransactionExplanationDto(
                    "AI_FALLBACK",
                    "Fyn, Fynora's AI assistant, suggested this category from the description.",
                    List.of("No rule, learned pattern, keyword, or shared merchant history matched.",
                            "If this isn't right, correcting it teaches Fynora for next time."),
                    confidence, reconciliation);
            case MERCHANT_DEFAULT -> defaultExplanation(t, confidence, reconciliation);
        };
    }

    private TransactionExplanationDto ruleExplanation(Transaction t, String source, String fallbackSummary,
                                                        Integer confidence,
                                                        TransactionExplanationDto.ReconciliationExplanationDto reconciliation) {
        CategoryRule rule = t.getDecisionRuleId() == null
                ? null : categoryRuleRepository.findById(t.getDecisionRuleId()).orElse(null);
        // A rule can be edited or deleted after it matched -- the transaction it already
        // categorized keeps its decisionSource/decisionRuleId regardless, so this stays the
        // honest answer ("a rule matched, here's what's known about it now") rather than an
        // error when the id no longer resolves to today's rule set.
        if (rule == null) {
            return new TransactionExplanationDto(source, fallbackSummary,
                    List.of("The specific rule is no longer available (it may have been edited or removed since)."),
                    confidence, reconciliation);
        }
        String condition = fieldLabel(rule.getField()) + " " + operatorLabel(rule.getOperator())
                + " " + comparisonValueLabel(rule) + amountRangeLabel(rule);
        // A MARK_INVESTMENT rule can be the deciding rule too (CategorizationService
        // .applySideEffectRules records it), and a blank action value there means "Investments".
        String category = rule.getActionType() == CategoryRule.ActionType.MARK_INVESTMENT
                ? com.finora.service.CategorizationService.investmentCategoryName(rule)
                : rule.getActionValue();
        // The condition follows a full stop here, so it opens a new sentence: "Matched a rule you
        // created. Description contains ...". In the evidence line it follows a colon and stays as is.
        String summary = fallbackSummary + " " + sentenceStart(condition) + " → " + category + ".";
        return new TransactionExplanationDto(source, summary,
                List.of("Rule condition: " + condition, "Assigns category: " + category),
                confidence, reconciliation);
    }

    // Same fact as GmailReviewService.reasoningFor's "isn't auto-detected yet" caveat (independently
    // worded on purpose -- this is the after-the-fact ledger explanation, not the pre-approval
    // review queue). If C6.3 ships category detection, update both.
    private TransactionExplanationDto defaultExplanation(Transaction t, Integer confidence,
                                                           TransactionExplanationDto.ReconciliationExplanationDto reconciliation) {
        String categoryName = t.getCategoryId() == null ? "this category"
                : categoryRepository.findById(t.getCategoryId()).map(Category::getName).orElse("this category");
        if (t.getSource() == Transaction.Source.GMAIL_IMPORT) {
            return new TransactionExplanationDto("MERCHANT_DEFAULT",
                    "Imported from a Gmail receipt (" + merchantPhrase(t)
                            + "). Fynora doesn't auto-detect a category for this merchant yet, so it defaulted to \""
                            + categoryName + "\".",
                    List.of("No rule, learned pattern, or keyword matched this transaction."),
                    confidence, reconciliation);
        }
        return new TransactionExplanationDto("MERCHANT_DEFAULT",
                "No rule, learned pattern, or keyword matched, so this defaulted to \"" + categoryName + "\".",
                List.of(), confidence, reconciliation);
    }

    /**
     * "Why this match?" -- null for the common case ({@code OK}, nothing matched this row).
     * Reads {@code reconciliationExplanation}'s {@code reason} map straight through into bullet
     * lines rather than re-deriving anything; the matched counterpart id comes from the entity's
     * own status-specific column, not re-parsed out of that JSON, so it can never disagree with it.
     */
    private TransactionExplanationDto.ReconciliationExplanationDto reconciliationExplanationFor(Transaction t) {
        Transaction.ReconciliationStatus status = t.getReconciliationStatus();
        if (status == Transaction.ReconciliationStatus.OK) return null;

        UUID matchedId = switch (status) {
            case DUPLICATE -> t.getIsDuplicateOf();
            case TRANSFER -> t.getTransferPairId();
            case REFUND, REVERSAL -> t.getRefundOfTransactionId();
            // No counterpart transaction -- see ReconciliationExplanation.investmentTransfer's own
            // comment on why this classification has nothing to point at.
            case INVESTMENT_TRANSFER -> null;
            // No counterpart transaction either -- a superseded statement was replaced, not
            // matched against another row.
            case SUPERSEDED -> null;
            case OK -> null; // unreachable, guarded above
        };

        java.util.Map<String, Object> reason = reasonMap(t);
        String summary = status == Transaction.ReconciliationStatus.DUPLICATE && isGmailReceiptMatch(t)
                ? gmailReceiptSummary(t.getReconciliationExplanation()) : reconciliationSummary(status, reason);
        List<String> evidence = reason.isEmpty() ? List.of() : reconciliationEvidence(status, reason);
        return new TransactionExplanationDto.ReconciliationExplanationDto(
                status.name(), matchedId, summary, evidence);
    }

    @SuppressWarnings("unchecked")
    private java.util.Map<String, Object> reasonMap(Transaction t) {
        java.util.Map<String, Object> envelope = t.getReconciliationExplanation();
        Object reason = envelope == null ? null : envelope.get("reason");
        return reason instanceof java.util.Map<?, ?> m ? (java.util.Map<String, Object>) m : java.util.Map.of();
    }

    /** ReconciliationService's pass that sets a Gmail receipt aside for a bank payment. It matches on amount and
     *  a similar name within a few days, and stores what it found beside {@code type}, with no {@code reason}. */
    private static boolean isGmailReceiptMatch(Transaction t) {
        return t.getReconciliationExplanation() != null
                && "ACCOUNT_AGGREGATOR_GMAIL_AUTO_EXCLUDE".equals(t.getReconciliationExplanation().get("type"));
    }

    private static String gmailReceiptSummary(java.util.Map<String, Object> stored) {
        return "Matched as a duplicate: this Gmail receipt and a bank payment have the same amount and a similar name"
                + apartClause(stored, "daysApart") + ".";
    }

    private String reconciliationSummary(Transaction.ReconciliationStatus status, java.util.Map<String, Object> reason) {
        return switch (status) {
            case DUPLICATE -> "Matched as a duplicate of an existing transaction — same account, date, "
                    + "amount, and description.";
            case TRANSFER -> {
                if ("OWN_ACCOUNT_NAME".equals(reason.get("rule"))) {
                    String who = "PAYEE".equals(reason.get("direction")) ? "payee" : "sender";
                    yield "Money moved between your own accounts: the " + who + " on this payment is you.";
                }
                if ("OWN_ACCOUNT_PHONE".equals(reason.get("rule"))) {
                    String who = "PAYEE".equals(reason.get("direction")) ? "paid to" : "sent from";
                    yield "Money moved between your own accounts: it was " + who + " your own UPI ID, your mobile number.";
                }
                String apart = apartClause(reason, "dateDifferenceDays");
                if (Boolean.TRUE.equals(reason.get("manuallyMarkedByUser"))) {
                    yield "You marked this as a transfer between your own accounts" + apart + ".";
                }
                if (reason.get("sharedReference") != null) {
                    yield "Matched as a transfer between your own accounts: both sides carry the same reference" + apart + ".";
                }
                yield "Matched as a transfer between your own accounts" + apart + ".";
            }
            case REFUND -> {
                if (isUserConfirmed(reason)) yield "You told us this is a refund of an earlier purchase.";
                boolean sameMerchant = Boolean.TRUE.equals(reason.get("sameMerchant"));
                boolean keyword = Boolean.TRUE.equals(reason.get("refundKeyword"));
                if (reason.get("sharedReference") != null && !keyword && !sameMerchant) {
                    yield "Matched as a refund of an earlier purchase, based on the same reference on both.";
                }
                yield "Matched as a refund of an earlier purchase" + reasonClause(keyword, sameMerchant) + ".";
            }
            case REVERSAL -> {
                if (isUserConfirmed(reason)) yield "You told us this is a reversal of an earlier purchase.";
                // Found by the card's EMI conversion, not by a reversal word: its text has none.
                if (Boolean.TRUE.equals(reason.get("emiConversion")) && !Boolean.TRUE.equals(reason.get("reversalKeyword"))) {
                    yield "Matched as a reversal of an earlier purchase, because your card changed that purchase to EMI.";
                }
                boolean sameMerchant = Boolean.TRUE.equals(reason.get("sameMerchant"));
                yield "Matched as a reversal of an earlier purchase, based on the wording of this "
                        + "transaction's description" + (sameMerchant ? " and a matching merchant" : "") + ".";
            }
            case INVESTMENT_TRANSFER -> "Excluded from spend as an investment transfer — matched the "
                    + "\"Investments\" category, not counted as spending.";
            case SUPERSEDED -> "Excluded from spend — the statement this transaction came from was "
                    + "replaced by a later re-upload of the same period.";
            case OK -> ""; // unreachable, guarded by the caller
        };
    }

    private String reasonClause(boolean keyword, boolean sameMerchant) {
        if (keyword && sameMerchant) return ", based on both its wording and a matching merchant";
        if (keyword) return ", based on its wording";
        if (sameMerchant) return ", based on a matching merchant";
        return "";
    }

    /** One line per stored fact. A fact that was not stored gets no line, never a placeholder. */
    private List<String> reconciliationEvidence(Transaction.ReconciliationStatus status, java.util.Map<String, Object> reason) {
        List<String> lines = new java.util.ArrayList<>();
        switch (status) {
            case TRANSFER -> {
                if ("OWN_ACCOUNT_NAME".equals(reason.get("rule"))) {
                    addText(lines, "Name on the payment: ", reason, "nameOnPayment");
                    addText(lines, "Your account holder name: ", reason, "holderName");
                } else if ("OWN_ACCOUNT_PHONE".equals(reason.get("rule"))) {
                    addText(lines, "UPI ID on the payment: your mobile number, ending ", reason, "phoneLast4");
                } else {
                    addFlag(lines, reason, "oppositeDirection",
                            "One payment went out and the other came in", "Both payments went in the same direction");
                    java.math.BigDecimal difference = amount(reason, "amountDifference");
                    if (difference != null) {
                        lines.add(difference.signum() == 0 ? "Same amount on both sides"
                                : "The amounts differ by " + rupees(difference));
                    }
                    addDaysApart(lines, reason);
                    addSharedReference(lines, reason);
                }
            }
            case REFUND -> {
                addAmount(lines, "Refund amount: ", reason, "refundAmount");
                addAmount(lines, "Original purchase: ", reason, "purchaseAmount");
                addFlag(lines, reason, "partialRefund", "This is a partial refund", "Full refund");
                addSharedReference(lines, reason);
            }
            case REVERSAL -> {
                addAmount(lines, "Reversal amount: ", reason, "reversalAmount");
                addAmount(lines, "Original purchase: ", reason, "purchaseAmount");
                addFlag(lines, reason, "partialReversal", "This is a partial reversal", "Full reversal");
                addSharedReference(lines, reason);
            }
            case INVESTMENT_TRANSFER -> {
                addAmount(lines, "Amount: ", reason, "amount");
                addText(lines, "Category: ", reason, "category");
            }
            case DUPLICATE, OK, SUPERSEDED -> { }
        }
        return lines;
    }

    private static void addText(List<String> lines, String label, java.util.Map<String, Object> reason, String key) {
        Object value = reason.get(key);
        if (value != null && !value.toString().isBlank()) lines.add(label + value);
    }

    private static void addAmount(List<String> lines, String label, java.util.Map<String, Object> reason, String key) {
        java.math.BigDecimal value = amount(reason, key);
        if (value != null) lines.add(label + rupees(value));
    }

    private static void addFlag(List<String> lines, java.util.Map<String, Object> reason, String key,
                                String whenTrue, String whenFalse) {
        if (reason.get(key) instanceof Boolean value) lines.add(value ? whenTrue : whenFalse);
    }

    /** How far apart the two sides are, and the most days this match was allowed (not stored when the user marked it). */
    private static void addDaysApart(List<String> lines, java.util.Map<String, Object> reason) {
        Long days = wholeNumber(reason, "dateDifferenceDays");
        if (days == null) return;
        Long limit = wholeNumber(reason, "dayWindowApplied");
        lines.add((days == 0 ? "On the same day" : daysApart(days))
                + (limit == null || limit <= 0 ? "" : ". A match can be up to " + daysApart(limit) + "."));
    }

    /** Adds "Same reference on both sides, ending NNNN" when a shared reference linked the pair. */
    private static void addSharedReference(List<String> lines, java.util.Map<String, Object> reason) {
        Object ref = reason.get("sharedReference");
        if (ref == null) return;
        String s = ref.toString();
        lines.add("Same reference on both sides, ending " + s.substring(Math.max(0, s.length() - 4)));
    }

    private static boolean isUserConfirmed(java.util.Map<String, Object> reason) {
        return "USER_CONFIRMED".equals(reason.get("evidence"));
    }

    /** ", 2 days apart" to end a summary with, or nothing when the days were not stored. */
    private static String apartClause(java.util.Map<String, Object> stored, String key) {
        Long days = wholeNumber(stored, key);
        return days == null ? "" : days == 0 ? ", on the same day" : ", " + daysApart(days);
    }

    private static String daysApart(long days) {
        return days + (days == 1 ? " day apart" : " days apart");
    }

    private static Long wholeNumber(java.util.Map<String, Object> reason, String key) {
        return reason.get(key) instanceof Number n ? n.longValue() : null;
    }

    /** Amounts are stored as plain decimal text ({@code BigDecimal.toPlainString}). */
    private static java.math.BigDecimal amount(java.util.Map<String, Object> reason, String key) {
        Object value = reason.get(key);
        return value == null ? null : new java.math.BigDecimal(value.toString());
    }

    private String merchantPhrase(Transaction t) {
        if (t.getMerchantId() != null) {
            String name = merchantRepository.findById(t.getMerchantId())
                    .map(Merchant::getCanonicalName).orElse(null);
            if (name != null && !name.isBlank()) {
                return "\"" + name + "\"";
            }
        }
        return t.getMerchant() != null && !t.getMerchant().isBlank() ? "\"" + t.getMerchant() + "\"" : "this merchant";
    }

    /** Upper-cases the first letter: every {@link #fieldLabel} is plain lower-case English. */
    private static String sentenceStart(String text) {
        return text.isEmpty() ? text : Character.toUpperCase(text.charAt(0)) + text.substring(1);
    }

    private static String fieldLabel(CategoryRule.Field field) {
        return switch (field) {
            case DESCRIPTION -> "description";
            case MERCHANT -> "merchant";
            case AMOUNT -> "amount";
            case ACCOUNT_TYPE -> "account type";
            case PAYEE -> "payee";
        };
    }

    private static String operatorLabel(CategoryRule.Operator operator) {
        return switch (operator) {
            case CONTAINS -> "contains";
            case EQUALS -> "equals";
            case STARTS_WITH -> "starts with";
            case GT -> "is greater than";
            case LT -> "is less than";
            case BETWEEN -> "is between";
        };
    }

    /**
     * A rule's optional amount bounds (V248), inclusive -- a recurring-payment answer applies only to
     * payments of a similar amount, and the explanation has to say so or a same-payee payment it did
     * not file looks like the rule failed. Empty for an unbounded rule.
     */
    private static String amountRangeLabel(CategoryRule rule) {
        if (rule.getAmountMin() != null && rule.getAmountMax() != null) {
            return ", amount " + rupees(rule.getAmountMin()) + " to " + rupees(rule.getAmountMax());
        }
        if (rule.getAmountMin() != null) return ", amount at least " + rupees(rule.getAmountMin());
        if (rule.getAmountMax() != null) return ", amount up to " + rupees(rule.getAmountMax());
        return "";
    }

    /**
     * Indian grouping (₹1,20,000) as the apps show it, paise only when there are any. Built by hand:
     * the JDK's en-IN number format groups in thousands (measured: 120,000).
     */
    private static String rupees(java.math.BigDecimal value) {
        java.math.BigDecimal v = value.abs();
        boolean paise = v.stripTrailingZeros().scale() > 0;
        String plain = v.setScale(paise ? 2 : 0, java.math.RoundingMode.HALF_UP).toPlainString();
        String whole = paise ? plain.substring(0, plain.indexOf('.')) : plain;
        StringBuilder grouped = new StringBuilder();
        int firstGroup = whole.length() <= 3 ? whole.length() : 3;
        grouped.insert(0, whole.substring(whole.length() - firstGroup));
        for (int end = whole.length() - firstGroup; end > 0; end -= 2) {
            grouped.insert(0, whole.substring(Math.max(0, end - 2), end) + ",");
        }
        return (value.signum() < 0 ? "-₹" : "₹") + grouped + (paise ? plain.substring(plain.indexOf('.')) : "");
    }

    /**
     * {@code CategoryRule.comparisonValue} is opaque storage, not display text — for every
     * operator except BETWEEN it's already the one value the user typed, but {@code
     * RuleEngineService.matchesBetween}'s own doc comment says BETWEEN packs two numbers as
     * {@code "low,high"} (e.g. {@code "1000,5000"}). Quoting that literally would read as
     * {@code amount is between "1000,5000"} — the storage encoding leaking into a sentence this
     * class's own doc comment promises is plain English.
     */
    private static String comparisonValueLabel(CategoryRule rule) {
        if (rule.getOperator() != CategoryRule.Operator.BETWEEN) {
            return "\"" + rule.getComparisonValue() + "\"";
        }
        String[] parts = rule.getComparisonValue().split(",", 2);
        return parts.length == 2 ? parts[0].trim() + " and " + parts[1].trim()
                : "\"" + rule.getComparisonValue() + "\"";
    }

    /**
     * A past payment a service tag re-filed when it was saved: stored as chosen, as "apply to all
     * similar" stores it, but what the customer chose was the tag. Said so while the payment is still
     * where the tag put it; once the customer moves it, the choice is theirs.
     */
    private java.util.Optional<TransactionExplanationDto> filedByTagSave(
            UUID userId, Transaction t, Integer confidence,
            TransactionExplanationDto.ReconciliationExplanationDto reconciliation) {
        if (t.getCategoryId() == null) return java.util.Optional.empty();
        return tagFilings.findFirstByUserIdAndTxnIdOrderByCreatedAtDesc(userId, t.getId())
                .filter(f -> t.getCategoryId().equals(f.getCategoryId()))
                .flatMap(f -> java.util.Optional.ofNullable(com.finora.people.PersonRelationship.ofStored(f.getRelationship())))
                .flatMap(tag -> categoryRepository.findById(t.getCategoryId()).map(c -> new TransactionExplanationDto("MANUAL",
                        "Filed as " + c.getName() + " because you tagged this person as " + tag.label() + ".",
                        List.of("Change or remove the tag on their page in People."), confidence, reconciliation)));
    }

    /**
     * A person's service tag files their money-out payments, labelled LEARNED_PATTERN
     * ({@code CategorizationService.serviceTagSuggestion}). When the row's payee carries a tag whose
     * category is the row's own, the tag is why: "how you've categorized them before" would name
     * choices the customer never made.
     */
    private java.util.Optional<TransactionExplanationDto> filedByServiceTag(
            UUID userId, Transaction t, Integer confidence,
            TransactionExplanationDto.ReconciliationExplanationDto reconciliation) {
        // PersonServiceTags maps the payment's key through the customer's PayeeJoins, so a tag on
        // any spelling of a joined person explains this payment.
        return personServiceTags.serviceTagFor(userId, t.getCounterpartyKey(), t.getTxnType()).flatMap(tag -> {
            String categoryName = t.getCategoryId() == null ? null
                    : categoryRepository.findById(t.getCategoryId()).map(c -> c.getName()).orElse(null);
            if (categoryName == null || !tag.categoryName().map(categoryName::equalsIgnoreCase).orElse(false)) {
                return java.util.Optional.empty();
            }
            return java.util.Optional.of(new TransactionExplanationDto("LEARNED_PATTERN",
                    "Filed as " + categoryName + " because you tagged this person as " + tag.label() + ".",
                    List.of("Change or remove the tag on their page in People."), confidence, reconciliation));
        });
    }
}
