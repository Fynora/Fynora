package com.finora.people;

import com.finora.entity.LoanEntry;
import com.finora.validation.MoneyLimits;
import com.finora.validation.WholePaise;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Requests and responses of /api/v1/people (spec §7). */
public final class PeopleDtos {

    private PeopleDtos() {}

    /** {@code amount} null: as much as fits (what is left of the credit and of the bill). */
    public record LinkShareRequest(@NotNull UUID creditId, @NotNull UUID billId, @DecimalMin("0.01")
            @DecimalMax(value = MoneyLimits.MAX_AMOUNT_TEXT, message = "Share amount" + MoneyLimits.TOO_LARGE)
            @WholePaise(message = "Share amount" + MoneyLimits.FINER_THAN_PAISA) BigDecimal amount) {}

    /** People spec Part 11: several credits to one bill, linked in this order, each as much as fits. */
    public record LinkSharesRequest(@NotNull UUID billId,
            @NotNull @Size(min = 1, max = PeopleService.MAX_SHARES_AT_ONCE) List<@NotNull UUID> creditIds) {}

    public record ShareDto(UUID creditId, UUID billId, String label, LocalDate date, BigDecimal amount, boolean fromRule) {}

    /** LENT and REPAID on a payment out; PAID_BACK and BORROWED on money in. {@code amount} null: the
     *  payment's full amount, replacing any share links on it. Set: only that much -- the part of a
     *  credit left over after the bills it is linked to, which keeps its share links. */
    public record EntryRequest(@NotNull UUID txnId, @NotNull LoanEntry.Direction direction,
                               @DecimalMin("0.01")
                               @DecimalMax(value = MoneyLimits.MAX_AMOUNT_TEXT, message = "Amount" + MoneyLimits.TOO_LARGE)
                               @WholePaise(message = "Amount" + MoneyLimits.FINER_THAN_PAISA) BigDecimal amount,
                               /** With PAID_BACK only: the earlier payment out that this pays back. Both are
                                *  answered together (that one Lent, this one Paid back), or neither is. */
                               UUID lentTxnId,
                               /** True from an Insights question, which is only asked while the payment has no
                                *  answer: one given since (another tab, the person page) is the user's, so this
                                *  is refused rather than replacing it. Unset, as from the payment row or the
                                *  person page, an answer replaces the earlier one -- that is how it changes. */
                               Boolean fromQuestion) {
        public EntryRequest(UUID txnId, LoanEntry.Direction direction) {
            this(txnId, direction, null, null, null);
        }

        public EntryRequest(UUID txnId, LoanEntry.Direction direction, BigDecimal amount) {
            this(txnId, direction, amount, null, null);
        }

        public EntryRequest(UUID txnId, LoanEntry.Direction direction, BigDecimal amount, UUID lentTxnId) {
            this(txnId, direction, amount, lentTxnId, null);
        }
    }

    /** {@code lentEntryId}: the Lent answer saved with this one when the request named a
     *  {@code lentTxnId}; null otherwise. An app that sent one and gets null back is talking to an
     *  older server that ignored it. */
    public record EntryDto(UUID id, String personKey, UUID txnId, LoanEntry.Direction direction, BigDecimal amount,
                           UUID lentEntryId, java.time.LocalDate dueDate) {
        public EntryDto(UUID id, String personKey, UUID txnId, LoanEntry.Direction direction, BigDecimal amount,
                        UUID lentEntryId) {
            this(id, personKey, txnId, direction, amount, lentEntryId, null);
        }
    }

    /** Part 13: a Lent or Borrowed loan's or a split part's due date; null clears it. */
    public record DueDateRequest(java.time.LocalDate dueDate) {}

    public enum SettleHow { CASH, LET_GO }

    public record SettleRequest(@NotBlank @Size(max = 200) String personKey, @NotNull SettleHow how) {}

    /** Some or all of an open balance, paid in cash. {@code owed}: the balance the amount was typed against,
     *  signed as {@code owedToUser} is (negative: the user owes them). Cash leaves no bank row to tell a
     *  second tap from a second payment, so a balance that has moved since refuses the save. */
    public record CashRequest(@NotBlank @Size(max = 200) String personKey,
                              @NotNull @DecimalMin("0.01")
                              @DecimalMax(value = MoneyLimits.MAX_AMOUNT_TEXT, message = "Amount" + MoneyLimits.TOO_LARGE)
                              @WholePaise(message = "Amount" + MoneyLimits.FINER_THAN_PAISA) BigDecimal amount,
                              @NotNull BigDecimal owed) {}

    /** The credit and the bill the rule is made from: its sender, its bill's category and payee. */
    public record SplitRuleRequest(@NotNull UUID creditId, @NotNull UUID billId) {}

    public record SplitRuleDto(UUID id, String senderKey, UUID billCategoryId, String billCategory,
                               String billPayeeKey, String billMerchant) {}

    /** Positive {@code owedToUser}: they owe the user; negative: the user owes them. */
    public record PersonDto(String personKey, String label, BigDecimal owedToUser, LocalDate since, boolean family,
                            PersonRelationship relationship) {}

    /** One line of a person's history. {@code kind}: a loan entry's direction, or SHARE for a share they
     *  paid toward a bill. {@code entryId}: the loan entry it shows, which undoes it; null for a share
     *  (undone on its bill). Part 13: {@code open} -- on a LENT or BORROWED row (a loan entry's or a split
     *  part's), whether any of it is still open; null on every other row. {@code dueDate}: its due date while
     *  it is open, null otherwise. {@code partId}: the split part a part's LENT row shows. */
    /** {@code otherBillId} (Part 16, PR 3): the user's part of a bill a friend paid, kind BORROWED with no
     *  entry or part (an older app shows it as money borrowed); null otherwise. */
    public record TimelineItem(LocalDate date, String kind, BigDecimal amount, UUID txnId, UUID entryId, UUID splitBillId,
                               Boolean open, LocalDate dueDate, UUID partId, UUID otherBillId) {
        public TimelineItem(LocalDate date, String kind, BigDecimal amount, UUID txnId, UUID entryId, UUID splitBillId,
                            Boolean open, LocalDate dueDate, UUID partId) {
            this(date, kind, amount, txnId, entryId, splitBillId, open, dueDate, partId, null);
        }
        public TimelineItem(LocalDate date, String kind, BigDecimal amount, UUID txnId, UUID entryId) {
            this(date, kind, amount, txnId, entryId, null, null, null, null, null);
        }
        public TimelineItem(LocalDate date, String kind, BigDecimal amount, UUID txnId, UUID entryId, UUID splitBillId) {
            this(date, kind, amount, txnId, entryId, splitBillId, null, null, null, null);
        }
    }

    /** {@code bankLabel}: the bank's name for them while the user has given one (label is then the user's);
     *  null otherwise. {@code paymentTxnId}: their newest payment in an account the user still has, for the
     *  list of every payment with them (TransactionDto.FilterRequest {@code personOf}); null with none. */
    public record PersonDetailDto(String personKey, String label, BigDecimal owedToUser, LocalDate since,
                                  boolean family, List<TimelineItem> timeline, List<SplitRuleDto> rules,
                                  String bankLabel, UUID paymentTxnId, List<OpenItemDto> openItems,
                                  PersonRelationship relationship) {}

    /** What is still open with them, oldest first, on the side the balance is on (spec Part 10, the
     *  summary to share). {@code left}: how much of it is open; {@code original}: the whole of it.
     *  {@code kind}: LENT, BORROWED, REPAID, PAID_BACK or LET_GO. {@code note}: the first line of the
     *  user's own note on its payment, at most 40 characters; null with none. {@code txnId}: the user's
     *  payment it comes from (the split bill, or the money lent or paid); {@code otherBillId}: the bill a
     *  friend paid it comes from (Part 16). The trip page uses them to share only the trip's own lines. */
    public record OpenItemDto(LocalDate date, BigDecimal left, BigDecimal original, String kind, String note,
                              LocalDate dueDate, UUID txnId, UUID otherBillId) {
        public OpenItemDto(LocalDate date, BigDecimal left, BigDecimal original, String kind, String note) {
            this(date, left, original, kind, note, null, null, null);
        }
        public OpenItemDto(LocalDate date, BigDecimal left, BigDecimal original, String kind, String note,
                           LocalDate dueDate) {
            this(date, left, original, kind, note, dueDate, null, null);
        }
    }

    /** {@code relationship}: the tag to set (family follows it). {@code clearRelationship}: no tag, not family.
     *  {@code family} alone is what apps sent before tags: true makes someone Relative unless already a
     *  family tag; false clears a family tag and leaves any other tag. One of the three must be given. */
    public record PersonSettingsRequest(@NotBlank @Size(max = 200) String personKey, Boolean family,
                                        PersonRelationship relationship, Boolean clearRelationship) {
        /** The Family switch as apps sent it before tags. */
        public PersonSettingsRequest(String personKey, boolean family) {
            this(personKey, family, null, null);
        }
    }

    /** What saving person settings did. {@code filed}: past money-out payments a service tag re-filed.
     *  {@code undoId}: names this save for {@code POST /person/relationship-undo}; null when nothing
     *  was filed (Undo then only puts the previous tag back). Apps from before tags ignore both. */
    public record PersonSettingsResponse(int filed, UUID undoId) {
        public static final PersonSettingsResponse NOTHING_FILED = new PersonSettingsResponse(0, null);
    }

    /** What a tag would do before it is saved. {@code categoryName}: where its person's money-out
     *  payments go, null for a tag that files nothing. {@code willFile}: payments it would re-file.
     *  {@code keptAsSet}: money-out payments the customer set by hand, which stay as they are. */
    public record RelationshipPreviewDto(String categoryName, int willFile, int keptAsSet) {}

    /** Undo one save of a tag. {@code undoId} from that save's response (null when it filed nothing);
     *  {@code relationship} is the tag that save set: the Undo does nothing once the person's tag is
     *  another (a later save), since only then can a save that filed nothing, or an Undo already used,
     *  be told apart from the latest; {@code previousRelationship} is the tag to put back, null for none. */
    public record RelationshipUndoRequest(@NotBlank @Size(max = 200) String personKey, UUID undoId,
                                          @jakarta.validation.constraints.NotNull PersonRelationship relationship,
                                          PersonRelationship previousRelationship) {}

    /** {@code restored}: payments put back in the category they had. A payment the customer changed
     *  since keeps the customer's choice. */
    public record RelationshipUndoDto(int restored) {}

    /** {@code displayName}: the name to call them; blank or null goes back to the bank's. Trimmed, then
     *  at most 60 characters (checked after trimming, so the cap here is loose). */
    public record PersonNameRequest(@NotBlank @Size(max = 200) String personKey, @Size(max = 200) String displayName) {}

    /** {@code ownUpiId}: name@bank, or null to forget it. It goes into a payment request the user
     *  shares, so nothing else is kept -- no spaces, no '&' to add to the request. */
    public record PreferencesRequest(
            @Size(max = 100) @Pattern(regexp = "^[A-Za-z0-9._-]{2,256}@[A-Za-z]{2,64}$") String ownUpiId) {}

    public record PreferencesDto(String ownUpiId) {}

    /** The person on the other side of one transaction. */
    public record PersonRefDto(String personKey, String label) {}

    /** What one payment's row needs to offer only what can work. {@code trackable}: Fynora can tell
     *  who the payment was with, so it can carry a loan answer. {@code person}: who, when it can.
     *  {@code answer}: the loan answer the user already gave on it (lent, paid back, borrowed or
     *  repaid), or null. {@code shared}: how much of this money in is already someone's share of a bill
     *  (zero for a payment out); only what is left beside it can be answered. {@code owedToUser}: the
     *  person's balance (positive: they owe the user; negative: the user owes them), zero when untracked. */
    public record PaymentPeopleDto(boolean trackable, PersonRefDto person, EntryDto answer, BigDecimal shared,
                                   BigDecimal owedToUser, Boolean canChoosePerson, Boolean personChosen,
                                   Boolean canSplit, BigDecimal splitTotal,
                                   /** Part 13: with a LENT or BORROWED answer, whether any of that loan is still
                                    *  open; null with any other answer or none. */
                                   Boolean answerOpen) {
        public PaymentPeopleDto(boolean trackable, PersonRefDto person, EntryDto answer, BigDecimal shared,
                                BigDecimal owedToUser, Boolean canChoosePerson, Boolean personChosen) {
            this(trackable, person, answer, shared, owedToUser, canChoosePerson, personChosen, null, null, null);
        }
        public PaymentPeopleDto(boolean trackable, PersonRefDto person, EntryDto answer, BigDecimal shared,
                                BigDecimal owedToUser, Boolean canChoosePerson, Boolean personChosen,
                                Boolean canSplit, BigDecimal splitTotal) {
            this(trackable, person, answer, shared, owedToUser, canChoosePerson, personChosen, canSplit, splitTotal, null);
        }
    }

    // ---- split a bill (spec Part 7) ----

    /** One person in a split: an existing part ({@code partId}), one of the user's people ({@code personKey}),
     *  or someone new by name ({@code newName}). {@code amount}: BY AMOUNT only; {@code parts}: BY PARTS only.
     *  Equally and by parts, Fynora works the rupees out. */
    public record PartRequest(UUID partId, @Size(max = 200) String personKey, @Size(max = 200) String newName,
                              @DecimalMin("0.01")
                              @DecimalMax(value = MoneyLimits.MAX_AMOUNT_TEXT, message = "Amount" + MoneyLimits.TOO_LARGE)
                              @WholePaise(message = "Amount" + MoneyLimits.FINER_THAN_PAISA) BigDecimal amount,
                              @jakarta.validation.constraints.Min(1) @jakarta.validation.constraints.Max(100) Integer parts) {}

    /** {@code userParts}: the user's own parts, BY PARTS only (default 1). {@code repeat} (Part 7c): true splits
     *  later matching bills the same way, false stops that, null (an older app) leaves it as it is.
     *  {@code reimburse} (Part 12): an office reimbursement, one part (the employer's): the whole bill as BY
     *  PARTS with {@code userParts} 0 and the part on 1, or a typed amount as BY AMOUNT. Null (an older app)
     *  keeps what the split already is. */
    public record SplitRequest(@NotNull com.finora.entity.BillSplit.Mode mode,
                               @jakarta.validation.constraints.Min(0) @jakarta.validation.constraints.Max(100) Integer userParts,
                               @NotNull @Size(min = 1, max = 20) List<@NotNull @jakarta.validation.Valid PartRequest> parts,
                               Boolean repeat, Boolean reimburse,
                               /** Part 13: with {@code setDueDate} true, every part's due date (null clears it). Unset,
                                *  as from an older app, each part keeps its own and a new one has none. */
                               LocalDate dueDate, Boolean setDueDate) {
        public SplitRequest(com.finora.entity.BillSplit.Mode mode, Integer userParts, List<PartRequest> parts) {
            this(mode, userParts, parts, null, null, null, null);
        }
        public SplitRequest(com.finora.entity.BillSplit.Mode mode, Integer userParts, List<PartRequest> parts, Boolean repeat) {
            this(mode, userParts, parts, repeat, null, null, null);
        }
        public SplitRequest(com.finora.entity.BillSplit.Mode mode, Integer userParts, List<PartRequest> parts, Boolean repeat,
                            Boolean reimburse) {
            this(mode, userParts, parts, repeat, reimburse, null, null);
        }
    }

    /** Someone who has paid the user money (Part 12's "Who pays you back?"): a company too, not only people.
     *  {@code latest}: their newest payment in. */
    public record PayerDto(String personKey, String label, LocalDate latest) {}

    /** Money that paid a part; {@code creditId} null for cash. */
    public record PartPaymentDto(UUID paymentId, UUID creditId, LocalDate date, BigDecimal amount) {}

    /** {@code amount}: as saved; {@code counted}: what it lowers the bill by now (less once shares leave less of
     *  the bill, or only what was paid once let go); {@code paid} and {@code left} of that. */
    /** {@code paid} includes {@code cashOnPersonPage} and {@code paidBackOnPersonPage}. {@code cashOnPersonPage} /
     *  {@code letGoOnPersonPage}: what "Paid in cash" and "Let go" on the person's page closed of this part (undone
     *  there, not here). {@code paidBackOnPersonPage}: money in answered "paid back" (or so filed by the
     *  always-paid-back rule) that closed it; undone where it was answered. */
    public record PartDto(UUID partId, String personKey, String label, BigDecimal amount, Integer parts, BigDecimal counted,
                          BigDecimal paid, BigDecimal left, boolean letGo, List<PartPaymentDto> payments,
                          BigDecimal cashOnPersonPage, BigDecimal letGoOnPersonPage, BigDecimal paidBackOnPersonPage,
                          LocalDate dueDate) {
        public PartDto(UUID partId, String personKey, String label, BigDecimal amount, Integer parts, BigDecimal counted,
                       BigDecimal paid, BigDecimal left, boolean letGo, List<PartPaymentDto> payments,
                       BigDecimal cashOnPersonPage, BigDecimal letGoOnPersonPage, BigDecimal paidBackOnPersonPage) {
            this(partId, personKey, label, amount, parts, counted, paid, left, letGo, payments, cashOnPersonPage,
                    letGoOnPersonPage, paidBackOnPersonPage, null);
        }
    }

    /** A bill's split. {@code repeats} (Part 7c): later matching bills are split the same way. {@code available}: the bill less what is linked to it as shares, which the parts may
     *  take; {@code yourShare}: what the bill counts as the user's spending now. {@code parts} is empty for a
     *  bill not split. {@code cannotSplitReason}: why {@code canSplit} is false, in the user's words.
     *  {@code reimburse} (Part 12): an office reimbursement; its one part is the employer's. */
    public record SplitDto(UUID billId, BigDecimal billAmount, BigDecimal available, String mode, Integer userParts,
                           BigDecimal yourShare, List<PartDto> parts, boolean canSplit, String cannotSplitReason,
                           boolean repeats, boolean reimburse) {}

    /** "Paid by…": a credit or, with {@code creditId} null, cash of {@code amount}. With a credit, {@code amount}
     *  null takes as much as the part and the credit both have left. */
    public record PartPaymentRequest(UUID creditId,
                                     @DecimalMin("0.01")
                              @DecimalMax(value = MoneyLimits.MAX_AMOUNT_TEXT, message = "Amount" + MoneyLimits.TOO_LARGE)
                              @WholePaise(message = "Amount" + MoneyLimits.FINER_THAN_PAISA) BigDecimal amount) {}

    /** Money in that could have paid a part. {@code samePerson}: from the part's own person. {@code suggested}
     *  (Part 7b): within 14 days of the bill and from them -- or, for a person typed in by name, exactly what is
     *  left of the part; listed first. */
    public record PartCreditDto(UUID creditId, String label, LocalDate date, BigDecimal remaining, boolean samePerson,
                                boolean suggested) {}

    /** "Whose payment is this?" (Part 5): one person the payment can be said to be. {@code typed}: a
     *  person typed in by name, with no payment of their own. {@code latest}: their newest payment's
     *  day, null for a typed-in person with none. */
    public record WhoseCandidate(String personKey, String label, LocalDate latest, boolean typed) {}

    /** A row of the People list. {@code latest}: the person's newest payment, null for someone typed in with
     *  none. {@code owedToUser}: positive, they owe the user; negative, the user owes them; 0 when nothing is open. */
    public record PeopleListItem(String personKey, String label, LocalDate latest, boolean typed,
                                 PersonRelationship relationship, boolean family, BigDecimal owedToUser) {}

    /** {@code personKey}: one of the candidates; or {@code newName}: someone new, typed in by name. */
    public record ChoosePersonRequest(@Size(max = 200) String personKey, @Size(max = 200) String newName) {}

    /** A payment a share link can still take, and how much of it is left: a bill with no loan answer,
     *  or a credit, with something left after its shares (and, for a credit, its answered leftover). */
    /** What a client summing raw rows subtracts to count spending as Reports do (ReportRows): a payment
     *  in {@code notSpending} counts nothing (lent, or paid back to someone, and not let go); a bill in
     *  {@code sharedByBill} counts its amount less that much (others' shares, and what came back of a
     *  let-go loan), and so does a purchase in {@code refundedByPurchase} (the refunds linked to it). A
     *  credit in {@code moneyBack} takes its amount off its own category: a refund no purchase was found
     *  for, or a card adjustment. Other payments count in full. {@code notSpending} also holds the card
     *  bills linked to their statement. */
    public record SpendingAdjustmentsDto(Set<UUID> notSpending, Map<UUID, BigDecimal> sharedByBill,
                                         Map<UUID, BigDecimal> refundedByPurchase, Set<UUID> moneyBack) {}

    public record LinkableDto(UUID id, BigDecimal remaining) {}

    /** People Part 17 PR 2: the person a tapped reminder is about. */
    public record PushTargetDto(String personKey) {}

    // ---- events (Part 16) ----

    /** Create or edit an event. {@code status} null: ACTIVE on create, unchanged on edit. */
    public record EventRequest(@NotNull @Size(max = 200) String name, LocalDate startDate, LocalDate endDate,
                               com.finora.entity.Event.Status status) {}

    /** Payments to put in an event; {@code move} takes one out of another event first. */
    public record EventBillsRequest(@NotNull @Size(min = 1, max = EventService.MAX_BILLS_AT_ONCE) List<@NotNull UUID> billIds,
                                    boolean move) {}

    public record EventRefDto(UUID id, String name, com.finora.entity.Event.Status status) {}

    public record EventListItemDto(UUID id, String name, LocalDate startDate, LocalDate endDate,
                                   com.finora.entity.Event.Status status, int billCount, BigDecimal total) {}

    /** Office money on the event's reimbursable bills; null with none. */
    public record EventOffice(BigDecimal total, BigDecimal received, BigDecimal waiting) {}

    /** {@code total}: the bills, net of refunds linked to them. {@code yourShare}: what Reports counts as your
     *  spending for them. {@code owedToYou} / {@code youOwe}: what is open with people on these bills. */
    public record EventFigures(BigDecimal total, BigDecimal youPaid, BigDecimal yourShare, BigDecimal owedToYou,
                               BigDecimal youOwe, BigDecimal net, EventOffice office) {}

    public record EventPersonDto(String personKey, String name, BigDecimal theirPart, BigDecimal paid, BigDecimal letGo,
                                 BigDecimal owedToYou, BigDecimal youOwe, boolean family) {}

    /** {@code counted} false: deleted, or no longer a plain payment (a transfer, say); it adds nothing. */
    public record EventBillDto(UUID txnId, LocalDate date, String title, BigDecimal amount, BigDecimal yourShare,
                               boolean split, boolean reimbursable, boolean counted,
                               /** The payment's own amount, before refunds or shares: what the Split screen shows. */
                               BigDecimal paymentAmount,
                               /** Marked as money lent: it adds to what a person owes you, not to your share. */
                               boolean lent,
                               /** Paying a person back (R2): in no trip figure, since the bill it repays is counted. */
                               boolean payingBack) {}

    /**
     * A bill a friend paid on an event (Part 16, PR 3). The payer is one of the user's people ({@code payerKey})
     * or someone new by name ({@code payerNewName}): exactly one. {@code parts}: the others on the bill, as on a
     * split (by key or a new name; no part ids); the payer is never one of them. {@code includeMe} (default
     * true): the user is on the bill. EQUAL: one part each, the payer included, the payer keeping the paisa left
     * over. PARTS: {@code payerParts}, {@code myParts} and each part's {@code parts}. AMOUNT: {@code myAmount} and
     * each part's {@code amount}; the payer's is what is left. Together they come to at most {@code total}.
     */
    public record OtherBillRequest(@Size(max = 200) String payerKey, @Size(max = 200) String payerNewName,
                                   @NotNull LocalDate date,
                                   @NotNull @DecimalMin("0.01")
                                   @DecimalMax(value = MoneyLimits.MAX_AMOUNT_TEXT, message = "Total" + MoneyLimits.TOO_LARGE)
                                   @WholePaise(message = "Total" + MoneyLimits.FINER_THAN_PAISA) BigDecimal total,
                                   @NotBlank @Size(max = 60) String note,
                                   UUID categoryId,
                                   @NotNull com.finora.entity.BillSplit.Mode mode,
                                   @jakarta.validation.constraints.Min(0) @jakarta.validation.constraints.Max(100) Integer payerParts,
                                   Boolean includeMe,
                                   @jakarta.validation.constraints.Min(1) @jakarta.validation.constraints.Max(100) Integer myParts,
                                   @DecimalMin("0.01")
                                   @DecimalMax(value = MoneyLimits.MAX_AMOUNT_TEXT, message = "Amount" + MoneyLimits.TOO_LARGE)
                                   @WholePaise(message = "Amount" + MoneyLimits.FINER_THAN_PAISA) BigDecimal myAmount,
                                   @NotNull @Size(max = 20) List<@NotNull @jakarta.validation.Valid PartRequest> parts) {}

    /**
     * A bill a friend paid, on the event (Part 16, PR 3). {@code yourPart}: the user's part (0 when they are
     * not on it). {@code youOwe}: that part less the money already paid to the payer for it (a cancel-out
     * against what they owed the user is not money, so it still shows here, as on the trip's people).
     * {@code editable}: no money has gone to the payer for it yet (R1). {@code mode}: EQUAL, PARTS or AMOUNT.
     */
    public record OtherBillDto(UUID id, LocalDate date, String note, String payerKey, String payerName, BigDecimal total,
                               BigDecimal yourPart, BigDecimal youOwe, UUID categoryId, String category, String mode,
                               Integer payerParts, List<OtherPartDto> parts, boolean editable) {}

    /** One part of a friend's bill. {@code personKey} null: the user's own part. */
    public record OtherPartDto(String personKey, String name, BigDecimal amount, Integer parts) {}

    /** {@code otherBills} (Part 16, PR 3): bills friends paid on this event, newest first. */
    public record EventDto(UUID id, String name, LocalDate startDate, LocalDate endDate,
                           com.finora.entity.Event.Status status, EventFigures figures, List<EventPersonDto> people,
                           List<EventBillDto> bills, List<OtherBillDto> otherBills) {}
}
