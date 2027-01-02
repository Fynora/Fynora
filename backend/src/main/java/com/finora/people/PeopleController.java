package com.finora.people;

import com.finora.dto.ApiResponse;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.security.CurrentUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/** Shared payments and loans (docs/superpowers/specs/2026-10-18-shared-payments-and-loans-design.md). */
@RestController
@RequestMapping("/api/v1/people")
@Validated
public class PeopleController {

    private final PeopleService people;
    private final CurrentUser currentUser;

    /** Split a bill (Part 7); setter-injected so the controller tests that build this by hand need no change. */
    private BillSplitService splits;

    @org.springframework.beans.factory.annotation.Autowired
    void setSplits(BillSplitService splits) {
        this.splits = splits;
    }

    /** Part 7c; setter-injected for the same reason. */
    private SplitRepeatService repeats;

    @org.springframework.beans.factory.annotation.Autowired
    void setRepeats(SplitRepeatService repeats) {
        this.repeats = repeats;
    }

    /** Part 16; setter-injected for the same reason. */
    private EventService events;

    @org.springframework.beans.factory.annotation.Autowired
    void setEvents(EventService events) {
        this.events = events;
    }

    /** Part 16 PR 3; setter-injected for the same reason. */
    private FriendBillService friendBills;

    @org.springframework.beans.factory.annotation.Autowired
    void setFriendBills(FriendBillService friendBills) {
        this.friendBills = friendBills;
    }

    public PeopleController(PeopleService people, CurrentUser currentUser) {
        this.people = people;
        this.currentUser = currentUser;
    }

    /** Everyone with an open balance: positive, they owe you; negative, you owe them. */
    @GetMapping
    public ApiResponse<List<PeopleDtos.PersonDto>> peopleList() {
        return ApiResponse.ok(people.people(currentUser.id()));
    }

    /** The People list: everyone the apps treat as a person, newest payment first. */
    @GetMapping("/all")
    public ApiResponse<List<PeopleDtos.PeopleListItem>> peopleAll() {
        return ApiResponse.ok(people.everyone(currentUser.id()));
    }

    /** Rows for Insights' To look at, and the shares expected in for Coming up. */
    @GetMapping("/suggestions")
    public ApiResponse<PeopleSuggestions.PeopleSuggestionsResult> peopleSuggestions(
            @RequestParam(required = false) Set<String> also) {
        // Only kinds this server knows to hold back; anything else in the list is ignored.
        Set<String> asked = new HashSet<>(also == null ? Set.of() : also);
        asked.retainAll(PeopleSuggestions.ASKED_FOR);
        return ApiResponse.ok(people.suggestions(currentUser.id(), asked));
    }

    /** What the latest upload brought about money with people (Part 15); empty data when nothing. */
    @GetMapping("/upload-news")
    public ApiResponse<UploadNews.UploadNewsDto> peopleUploadNews() {
        return ApiResponse.ok(people.uploadNews(currentUser.id()));
    }

    /** People Part 17 PR 2: which person a tapped reminder is about. 404, the same for every miss,
     *  when the id is not one of the user's reminders. */
    @GetMapping("/push-target/{notificationId}")
    public ApiResponse<PeopleDtos.PushTargetDto> peoplePushTarget(@PathVariable UUID notificationId) {
        return ApiResponse.ok(new PeopleDtos.PushTargetDto(people.pushTarget(currentUser.id(), notificationId)
                .orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND))));
    }

    @GetMapping("/person")
    public ApiResponse<PeopleDtos.PersonDetailDto> peoplePerson(@RequestParam @NotBlank String key) {
        return ApiResponse.ok(people.person(currentUser.id(), key));
    }

    /** The person a transaction was with, for its details to open their page. 422 when its payee
     *  key does not name one person. */
    @GetMapping("/of-transaction/{txnId}")
    public ApiResponse<PeopleDtos.PersonRefDto> peoplePersonOf(@PathVariable UUID txnId) {
        return ApiResponse.ok(people.personOf(currentUser.id(), txnId));
    }

    /** One payment's row: whether its person can be tracked, who, and the loan answer already on
     *  it, so the row offers only what can work. */
    @GetMapping("/transactions/{txnId}")
    public ApiResponse<PeopleDtos.PaymentPeopleDto> peoplePaymentPeople(@PathVariable UUID txnId) {
        return ApiResponse.ok(people.paymentPeople(currentUser.id(), txnId));
    }

    /** "Whose payment is this?" (Part 5): the people an unclear payment can be said to be. Empty for a
     *  payment whose bank line already says who. */
    @GetMapping("/transactions/{txnId}/whose")
    public ApiResponse<List<PeopleDtos.WhoseCandidate>> peopleWhoseCandidates(
            @PathVariable UUID txnId,
            @RequestParam(required = false) @jakarta.validation.constraints.Size(max = 60) String q) {
        return ApiResponse.ok(people.whoseCandidates(currentUser.id(), txnId, q));
    }

    /** Says an unclear payment was one person's (an existing one, or someone new by name); returns the
     *  payment's row as it now reads. */
    @PutMapping("/transactions/{txnId}/person")
    public ApiResponse<PeopleDtos.PaymentPeopleDto> peopleChoosePerson(
            @PathVariable UUID txnId, @Valid @RequestBody PeopleDtos.ChoosePersonRequest request) {
        return ApiResponse.ok(people.choosePerson(currentUser.id(), txnId, request), "Saved");
    }

    /** "Not their payment": the payment is unclear again. */
    @DeleteMapping("/transactions/{txnId}/person")
    public ApiResponse<PeopleDtos.PaymentPeopleDto> peopleClearPerson(@PathVariable UUID txnId) {
        return ApiResponse.ok(people.clearPerson(currentUser.id(), txnId), "Removed");
    }

    /** Of these payments, the ones a share link can still take and what is left of each, so a picker
     *  lists only what the link would accept. At most 100 ids. */
    @GetMapping("/linkable")
    public ApiResponse<List<PeopleDtos.LinkableDto>> peopleLinkable(
            @RequestParam @jakarta.validation.constraints.Size(max = PeopleService.MAX_LINKABLE_IDS) List<UUID> ids) {
        return ApiResponse.ok(people.linkable(currentUser.id(), ids));
    }

    /** What the web Ledger's summary subtracts from its own sum of rows so its spending matches Reports. */
    @GetMapping("/spending-adjustments")
    public ApiResponse<PeopleDtos.SpendingAdjustmentsDto> peopleSpendingAdjustments() {
        return ApiResponse.ok(people.spendingAdjustments(currentUser.id()));
    }

    /** Relationships spec §5.2: a service tag also re-files the person's past money-out payments;
     *  the response says how many and names the save for Undo. Apps from before tags ignore data. */
    @PutMapping("/person/settings")
    public ApiResponse<PeopleDtos.PersonSettingsResponse> peoplePersonSettings(@Valid @RequestBody PeopleDtos.PersonSettingsRequest request) {
        return ApiResponse.ok(people.setPersonSettings(currentUser.id(), request), "Saved");
    }

    /** What saving {@code relationship} on this person would re-file, for the confirm step (§5.1). */
    @GetMapping("/person/relationship-preview")
    public ApiResponse<PeopleDtos.RelationshipPreviewDto> peopleRelationshipPreview(
            @RequestParam @NotBlank String key, @RequestParam PersonRelationship relationship) {
        return ApiResponse.ok(people.relationshipPreview(currentUser.id(), key, relationship));
    }

    /** The Undo after saving a tag (§5.4). */
    @PostMapping("/person/relationship-undo")
    public ApiResponse<PeopleDtos.RelationshipUndoDto> peopleRelationshipUndo(@Valid @RequestBody PeopleDtos.RelationshipUndoRequest request) {
        return ApiResponse.ok(people.undoRelationship(currentUser.id(), request), "Undone");
    }

    /** People spec Part 8: the name to call someone; blank or null goes back to the bank's. Kept apart
     *  from /person/settings so an older app's family switch can never clear a name. */
    @PutMapping("/person/name")
    public ApiResponse<PeopleDtos.PersonRefDto> peopleRenamePerson(@Valid @RequestBody PeopleDtos.PersonNameRequest request) {
        return ApiResponse.ok(people.renamePerson(currentUser.id(), request), "Saved");
    }

    /** Link a credit to a bill as someone's share of it. */
    @PostMapping("/shares")
    public ApiResponse<PeopleDtos.ShareDto> peopleLinkShare(@Valid @RequestBody PeopleDtos.LinkShareRequest request) {
        return ApiResponse.ok(people.link(currentUser.id(), request));
    }

    /** People spec Part 11: several credits to one bill in one go, in order, each as much as fits; all or none. */
    @PostMapping("/shares/batch")
    public ApiResponse<List<PeopleDtos.ShareDto>> peopleLinkShares(@Valid @RequestBody PeopleDtos.LinkSharesRequest request) {
        return ApiResponse.ok(people.linkAll(currentUser.id(), request));
    }

    @DeleteMapping("/shares")
    public ApiResponse<Void> peopleUnlinkShare(@RequestParam UUID creditId, @RequestParam UUID billId) {
        people.unlink(currentUser.id(), creditId, billId);
        return ApiResponse.ok(null, "Removed");
    }

    @GetMapping("/bills/{billId}/shares")
    public ApiResponse<List<PeopleDtos.ShareDto>> peopleBillShares(@PathVariable UUID billId) {
        return ApiResponse.ok(people.billShares(currentUser.id(), billId));
    }

    // ---- split a bill (Part 7) ----

    /** The bill's split as it reads now; no parts for a bill not split. */
    @GetMapping("/bills/{billId}/split")
    public ApiResponse<PeopleDtos.SplitDto> peopleBillSplit(@PathVariable UUID billId) {
        return ApiResponse.ok(splits.split(currentUser.id(), billId));
    }

    /** Splits the bill, or edits its split: equally, by amount or by parts. */
    @PutMapping("/bills/{billId}/split")
    public ApiResponse<PeopleDtos.SplitDto> peopleSaveBillSplit(@PathVariable UUID billId,
                                                               @Valid @RequestBody PeopleDtos.SplitRequest request) {
        // Part 7c: bills a repeat matches are split first, so stopping it still splits the ones already in.
        if (repeats != null) repeats.apply(currentUser.id());
        return ApiResponse.ok(splits.save(currentUser.id(), billId, request));
    }

    /** Undoes the split: every part goes, and money that paid one is unanswered again. */
    @DeleteMapping("/bills/{billId}/split")
    public ApiResponse<Void> peopleUndoBillSplit(@PathVariable UUID billId) {
        splits.undo(currentUser.id(), billId);
        return ApiResponse.ok(null, "Removed");
    }

    /** The people a bill can be split with; {@code q} narrows by name. */
    @GetMapping("/split-candidates")
    public ApiResponse<List<PeopleDtos.WhoseCandidate>> peopleSplitCandidates(
            @RequestParam(required = false) @jakarta.validation.constraints.Size(max = 60) String q) {
        return ApiResponse.ok(people.splitCandidates(currentUser.id(), q));
    }

    // ---- events (Part 16) ----

    /** The user's events: active and finished first, archived last. */
    @GetMapping("/events")
    public ApiResponse<List<PeopleDtos.EventListItemDto>> peopleEvents() {
        return ApiResponse.ok(events.list(currentUser.id()));
    }

    @PostMapping("/events")
    public ApiResponse<PeopleDtos.EventDto> peopleCreateEvent(@Valid @RequestBody PeopleDtos.EventRequest request) {
        return ApiResponse.ok(events.create(currentUser.id(), request));
    }

    /** The event's figures, people and payments. */
    @GetMapping("/events/{eventId}")
    public ApiResponse<PeopleDtos.EventDto> peopleEvent(@PathVariable UUID eventId) {
        return ApiResponse.ok(events.summary(currentUser.id(), eventId));
    }

    @PutMapping("/events/{eventId}")
    public ApiResponse<PeopleDtos.EventDto> peopleEditEvent(@PathVariable UUID eventId,
                                                          @Valid @RequestBody PeopleDtos.EventRequest request) {
        return ApiResponse.ok(events.edit(currentUser.id(), eventId, request));
    }

    /** Takes the grouping away; the payments and every figure stay as they are. */
    @DeleteMapping("/events/{eventId}")
    public ApiResponse<Void> peopleDeleteEvent(@PathVariable UUID eventId) {
        events.delete(currentUser.id(), eventId);
        return ApiResponse.ok(null, "Removed");
    }

    /** A bill a friend paid, on this event (Part 16, PR 3): what the user owes the payer for it. */
    @PostMapping("/events/{eventId}/other-bills")
    @org.springframework.web.bind.annotation.ResponseStatus(org.springframework.http.HttpStatus.CREATED)
    public ApiResponse<PeopleDtos.EventDto> peopleAddFriendBill(@PathVariable UUID eventId,
                                                              @Valid @RequestBody PeopleDtos.OtherBillRequest request) {
        return ApiResponse.ok(friendBills.add(currentUser.id(), eventId, request));
    }

    /** Changes a friend's bill; refused once money has gone to them for it. */
    @PutMapping("/events/{eventId}/other-bills/{otherBillId}")
    public ApiResponse<PeopleDtos.EventDto> peopleEditFriendBill(@PathVariable UUID eventId, @PathVariable UUID otherBillId,
                                                               @Valid @RequestBody PeopleDtos.OtherBillRequest request) {
        return ApiResponse.ok(friendBills.edit(currentUser.id(), eventId, otherBillId, request));
    }

    /** Removes a friend's bill (also the Undo after adding one); refused once money has gone to them for it. */
    @DeleteMapping("/events/{eventId}/other-bills/{otherBillId}")
    public ApiResponse<PeopleDtos.EventDto> peopleRemoveFriendBill(@PathVariable UUID eventId, @PathVariable UUID otherBillId) {
        return ApiResponse.ok(friendBills.delete(currentUser.id(), eventId, otherBillId));
    }

    /** Puts payments in the event; {@code move} takes one out of another event first. */
    @PutMapping("/events/{eventId}/bills")
    public ApiResponse<PeopleDtos.EventDto> peopleAddEventBills(@PathVariable UUID eventId,
                                                              @Valid @RequestBody PeopleDtos.EventBillsRequest request) {
        return ApiResponse.ok(events.addBills(currentUser.id(), eventId, request));
    }

    @DeleteMapping("/events/{eventId}/bills/{billId}")
    public ApiResponse<PeopleDtos.EventDto> peopleRemoveEventBill(@PathVariable UUID eventId, @PathVariable UUID billId) {
        return ApiResponse.ok(events.removeBill(currentUser.id(), eventId, billId));
    }

    /** The event a payment is in; null when it is in none. */
    @GetMapping("/events/of-bill/{billId}")
    public ApiResponse<PeopleDtos.EventRefDto> peopleEventOfBill(@PathVariable UUID billId) {
        return ApiResponse.ok(events.eventOfBill(currentUser.id(), billId));
    }

    /** "Who pays you back?" for an office reimbursement (Part 12): everyone who has sent the user money. */
    @GetMapping("/payers")
    public ApiResponse<List<PeopleDtos.PayerDto>> peoplePayers() {
        return ApiResponse.ok(people.payers(currentUser.id()));
    }

    /** Money in that could have paid this part. */
    @GetMapping("/split-parts/{partId}/credits")
    public ApiResponse<List<PeopleDtos.PartCreditDto>> peopleSplitPartCredits(@PathVariable UUID partId) {
        return ApiResponse.ok(splits.credits(currentUser.id(), partId));
    }

    /** Marks a part paid, by a credit or in cash. */
    @PostMapping("/split-parts/{partId}/payments")
    public ApiResponse<PeopleDtos.SplitDto> peoplePaySplitPart(@PathVariable UUID partId,
                                                              @Valid @RequestBody PeopleDtos.PartPaymentRequest request) {
        return ApiResponse.ok(splits.pay(currentUser.id(), partId, request));
    }

    /** Takes one payment off its part. */
    @DeleteMapping("/split-payments/{paymentId}")
    public ApiResponse<PeopleDtos.SplitDto> peopleUnpaySplitPart(@PathVariable UUID paymentId) {
        return ApiResponse.ok(splits.unpay(currentUser.id(), paymentId));
    }

    /** Lets the unpaid rest of a part go. */
    @PostMapping("/split-parts/{partId}/let-go")
    public ApiResponse<PeopleDtos.SplitDto> peopleLetSplitPartGo(@PathVariable UUID partId) {
        return ApiResponse.ok(splits.letGo(currentUser.id(), partId));
    }

    @DeleteMapping("/split-parts/{partId}/let-go")
    public ApiResponse<PeopleDtos.SplitDto> peopleUndoSplitPartLetGo(@PathVariable UUID partId) {
        return ApiResponse.ok(splits.undoLetGo(currentUser.id(), partId));
    }

    /** Lent, paid back, borrowed or repaid -- for that payment's full amount. */
    @PostMapping("/entries")
    public ApiResponse<PeopleDtos.EntryDto> peopleAddEntry(@Valid @RequestBody PeopleDtos.EntryRequest request) {
        return ApiResponse.ok(people.addEntry(currentUser.id(), request));
    }

    /** Part 13: when a Lent or Borrowed loan is due; a null date clears it. */
    @PutMapping("/entries/{id}/due-date")
    public ApiResponse<PeopleDtos.EntryDto> peopleSetEntryDueDate(@PathVariable UUID id,
                                                                 @Valid @RequestBody PeopleDtos.DueDateRequest request) {
        return ApiResponse.ok(people.setEntryDueDate(currentUser.id(), id, request.dueDate()));
    }

    /** Part 13: when one person's part of a split bill is due; a null date clears it. */
    @PutMapping("/split-parts/{partId}/due-date")
    public ApiResponse<PeopleDtos.SplitDto> peopleSetSplitPartDueDate(@PathVariable UUID partId,
                                                                     @Valid @RequestBody PeopleDtos.DueDateRequest request) {
        return ApiResponse.ok(splits.setPartDueDate(currentUser.id(), partId, request.dueDate()));
    }

    @DeleteMapping("/entries/{id}")
    public ApiResponse<Void> peopleDeleteEntry(@PathVariable UUID id) {
        people.deleteEntry(currentUser.id(), id);
        return ApiResponse.ok(null, "Removed");
    }

    /** Close what a person owes: paid in cash, or let it go. */
    @PostMapping("/settle")
    public ApiResponse<Void> peopleSettle(@Valid @RequestBody PeopleDtos.SettleRequest request) {
        people.settle(currentUser.id(), request);
        return ApiResponse.ok(null, "Saved");
    }

    /** Some or all of what is open with a person, paid in cash. */
    @PostMapping("/cash")
    public ApiResponse<Void> peopleCash(@Valid @RequestBody PeopleDtos.CashRequest request) {
        people.payCash(currentUser.id(), request);
        return ApiResponse.ok(null, "Saved");
    }

    @PostMapping("/split-rules")
    public ApiResponse<PeopleDtos.SplitRuleDto> peopleAddSplitRule(@Valid @RequestBody PeopleDtos.SplitRuleRequest request) {
        return ApiResponse.ok(people.addSplitRule(currentUser.id(), request));
    }

    @DeleteMapping("/split-rules/{id}")
    public ApiResponse<Void> peopleRemoveSplitRule(@PathVariable UUID id) {
        people.removeSplitRule(currentUser.id(), id);
        return ApiResponse.ok(null, "Removed");
    }

    @GetMapping("/preferences")
    public ApiResponse<PeopleDtos.PreferencesDto> peoplePreferences() {
        return ApiResponse.ok(people.preferences(currentUser.id()));
    }

    @PutMapping("/preferences")
    public ApiResponse<PeopleDtos.PreferencesDto> peopleSetPreferences(@Valid @RequestBody PeopleDtos.PreferencesRequest request) {
        return ApiResponse.ok(people.setPreferences(currentUser.id(), request));
    }
}
