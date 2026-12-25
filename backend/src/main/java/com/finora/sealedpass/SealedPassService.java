package com.finora.sealedpass;

import com.finora.activation.ReportingDay;
import com.finora.entity.Plan;
import com.finora.entity.ReferralGrant;
import com.finora.entity.Subscription;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.repository.PlanRepository;
import com.finora.repository.SubscriptionRepository;
import com.finora.repository.UserRepository;
import com.finora.sealedpass.SealedPassDto.CreatedPassDto;
import com.finora.sealedpass.SealedPassDto.MyPassesDto;
import com.finora.sealedpass.SealedPassDto.PassLinkDto;
import com.finora.sealedpass.SealedPassDto.PassPreviewDto;
import com.finora.sealedpass.SealedPassDto.PassSeenStep;
import com.finora.sealedpass.SealedPassDto.ReceivedPassDto;
import com.finora.service.ReferralService;
import com.finora.service.ResendRequestEmail;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

/**
 * Making, showing and claiming sealed passes. What happens when the friend's first statement is
 * saved is {@link SealedPassRewardService}'s.
 *
 * <p>Never logs a code: whoever holds one can claim the pass.
 */
@Service
public class SealedPassService {

    public static final int PASSES_PER_MONTH = 3;
    public static final int REWARDS_PER_YEAR = 3;
    static final int LINK_DAYS = 30;
    private static final int DAYS = 30;
    private static final int FRIEND_DAYS_FROM_A_PAYING_SENDER = 60;
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("d MMMM", Locale.ENGLISH);
    private static final String CLOSED = "This pass has already been used, or its last day has passed.";

    private final SealedPassRepository passes;
    private final UserRepository users;
    private final SubscriptionRepository subscriptions;
    private final PlanRepository plans;
    private final ReferralService referrals;
    private final SealedPassAccess access;
    private final ReportingDay reportingDay;

    public SealedPassService(SealedPassRepository passes, UserRepository users,
                             SubscriptionRepository subscriptions, PlanRepository plans, ReferralService referrals,
                             SealedPassAccess access, ReportingDay reportingDay) {
        this.passes = passes;
        this.users = users;
        this.subscriptions = subscriptions;
        this.plans = plans;
        this.referrals = referrals;
        this.access = access;
        this.reportingDay = reportingDay;
    }

    /** One sender's passes and rewards are counted by one request at a time. */
    static String senderKey(UUID senderId) { return "sealed-pass-sender:" + senderId; }

    /** One new person takes one offer at a time: a pass or a referral code (ReferralService.applyCode). */
    public static String friendKey(UUID friendId) { return "sealed-pass-friend:" + friendId; }

    @Transactional
    public CreatedPassDto create(UUID senderId, SealedPassQuestion question) {
        User sender = users.findById(senderId).orElseThrow();
        if (!access.onFor(sender)) throw new ApiException(HttpStatus.NOT_FOUND, "Passes aren't available right now.");
        if (!sender.isPhoneVerified()) throw refused("Verify your phone number first.");
        if (!hasSavedAStatement(senderId)) throw refused("Save a bank statement first, then send a pass.");

        passes.lock(senderKey(senderId));
        int sent = sentThisMonth(senderId);
        if (sent >= PASSES_PER_MONTH) {
            throw refused("You've sent your " + PASSES_PER_MONTH + " passes this month. New ones on "
                    + nextMonth().format(DAY) + ".");
        }
        Instant now = reportingDay.now();
        Terms terms = termsFor(senderId, now);
        SealedPass pass = passes.save(new SealedPass(senderId, SealedPassCodes.next(), question, terms.friendDays(),
                terms.senderDays(), now, now.plus(LINK_DAYS, ChronoUnit.DAYS)));
        return new CreatedPassDto(pass.getCode(), question, terms.friendDays(), terms.senderDays(), lastDay(pass),
                PASSES_PER_MONTH - sent - 1);
    }

    @Transactional(readOnly = true)
    public MyPassesDto mine(UUID userId) {
        User user = users.findById(userId).orElseThrow();
        boolean enabled = access.onFor(user);
        Instant now = reportingDay.now();
        int sent = sentThisMonth(userId);
        int left = Math.max(0, PASSES_PER_MONTH - sent);
        String blocked = null;
        if (!user.isPhoneVerified()) blocked = "PHONE";
        else if (!hasSavedAStatement(userId)) blocked = "STATEMENT";
        else if (left == 0) blocked = "NONE_LEFT";
        Terms terms = termsFor(userId, now);
        return new MyPassesDto(enabled, enabled && blocked == null, blocked, left, nextMonth(), sent,
                passes.countBySenderUserIdAndCreatedAtGreaterThanEqualAndUsedAtIsNotNull(userId, monthStart()),
                rewardsInTheLastYear(userId, now), REWARDS_PER_YEAR, terms.friendDays(), terms.senderDays(),
                passes.findByClaimedBy(userId).map(this::received).orElse(null), enabled ? linksOf(userId, now) : List.of());
    }

    /** Claimed ones too: leaving them out would tell the sender who has joined. */
    private List<PassLinkDto> linksOf(UUID userId, Instant now) {
        return passes.findBySenderUserIdAndExpiresAtAfterOrderByCreatedAtDesc(userId, now).stream()
                .map(p -> new PassLinkDto(p.getCode(), p.getQuestion(), lastDay(p))).toList();
    }

    @Transactional(readOnly = true)
    public PassPreviewDto preview(String rawCode) {
        SealedPass pass = open(rawCode);
        if (pass == null) return PassPreviewDto.CLOSED;
        return new PassPreviewDto(true, senderFirstName(pass), pass.getQuestion(), pass.getFriendDays(),
                pass.getSenderDays(), lastDay(pass));
    }

    /** For the admin totals: how many links were opened, and how many people said "I don't have it yet". */
    @Transactional
    public void seen(String rawCode, PassSeenStep step) {
        SealedPass pass = open(rawCode);
        if (pass == null) return;
        if (step == PassSeenStep.OPENED) passes.markOpened(pass.getCode(), reportingDay.now());
        else passes.markNotReady(pass.getCode(), reportingDay.now());
    }

    /** Claiming the same pass again answers with it: a retried request, or the link opened twice. */
    @Transactional
    public ReceivedPassDto claim(UUID userId, String rawCode) {
        String code = SealedPassCodes.normalize(rawCode);
        passes.lock(friendKey(userId));
        SealedPass already = passes.findByClaimedBy(userId).orElse(null);
        if (already != null) {
            if (already.getCode().equals(code)) return received(already);
            throw refused("You've already opened a pass.");
        }
        SealedPass pass = open(code);
        if (pass == null) throw refused(CLOSED);
        if (userId.equals(pass.getSenderUserId())) throw refused("You can't open your own pass.");
        if (!users.findById(userId).orElseThrow().isPhoneVerified()) throw refused("Verify your phone number first.");
        if (hasSavedAStatement(userId)) {
            throw refused("Passes are for your first statement, and you've already saved one.");
        }
        if (referrals.hasEverSubscribed(userId)) throw refused("Passes are for people new to Plus.");
        if (referrals.wasReferred(userId)) throw refused("You've already used a friend's code.");
        if (passes.claim(pass.getId(), userId, reportingDay.now()) == 0) throw refused(CLOSED);
        return received(pass);
    }

    /** The pass this code opens now, or null for every reason it cannot be claimed. */
    private SealedPass open(String rawCode) {
        String code = SealedPassCodes.normalize(rawCode);
        if (code == null) return null;
        SealedPass pass = passes.findByCode(code).orElse(null);
        if (pass == null || pass.getClaimedAt() != null || !pass.getExpiresAt().isAfter(reportingDay.now())) return null;
        // Judged by who sent it, so a test account's link also works for the new account it is tried with.
        boolean senderHasIt = pass.getSenderUserId() != null && users.findById(pass.getSenderUserId())
                .filter(u -> User.STATUS_ACTIVE.equals(u.getStatus())).filter(access::onFor).isPresent();
        return senderHasIt ? pass : null;
    }

    private record Terms(int friendDays, int senderDays) {}

    private Terms termsFor(UUID senderId, Instant now) {
        if (paysForPlus(senderId)) return new Terms(FRIEND_DAYS_FROM_A_PAYING_SENDER, 0);
        return new Terms(DAYS, rewardsInTheLastYear(senderId, now) >= REWARDS_PER_YEAR ? 0 : DAYS);
    }

    /** A paid plan now, its renewal being retried included. Not a trial, and not free Plus. */
    private boolean paysForPlus(UUID userId) {
        for (String status : new String[] {Subscription.STATUS_ACTIVE, Subscription.STATUS_PAST_DUE}) {
            String plan = subscriptions.findFirstByUserIdAndStatusOrderByCreatedAtDesc(userId, status)
                    .flatMap(s -> plans.findById(s.getPlanId())).map(Plan::getCode).orElse(null);
            if (ReferralGrant.tierRank(plan) > 0) return true;
        }
        return false;
    }

    int rewardsInTheLastYear(UUID senderId, Instant now) {
        return passes.countBySenderUserIdAndSenderRewardedAtAfter(senderId, now.minus(365, ChronoUnit.DAYS));
    }

    boolean hasSavedAStatement(UUID userId) {
        return passes.firstSavedStatement(userId).isPresent();
    }

    private int sentThisMonth(UUID userId) {
        return passes.countBySenderUserIdAndCreatedAtGreaterThanEqual(userId, monthStart());
    }

    private Instant monthStart() {
        return reportingDay.today().withDayOfMonth(1).atStartOfDay(reportingDay.zone()).toInstant();
    }

    private LocalDate nextMonth() {
        return reportingDay.today().withDayOfMonth(1).plusMonths(1);
    }

    private LocalDate lastDay(SealedPass pass) {
        return pass.getExpiresAt().atZone(reportingDay.zone()).toLocalDate();
    }

    private ReceivedPassDto received(SealedPass pass) {
        return new ReceivedPassDto(pass.getQuestion(), senderFirstName(pass), pass.getFriendDays(),
                pass.getSenderDays(), pass.getUsedAt() != null);
    }

    private String senderFirstName(SealedPass pass) {
        if (pass.getSenderUserId() == null) return null;
        return users.findById(pass.getSenderUserId())
                .filter(u -> User.STATUS_ACTIVE.equals(u.getStatus()))
                .map(u -> ResendRequestEmail.firstNameOf(u.getFullName())).orElse(null);
    }

    private static ApiException refused(String message) {
        return new ApiException(HttpStatus.CONFLICT, message);
    }

    /** The question on the pass this person has claimed and not used yet. */
    @Transactional(readOnly = true)
    public Optional<SealedPassQuestion> waitingQuestion(UUID userId) {
        return passes.findByClaimedBy(userId).filter(p -> p.getUsedAt() == null).map(SealedPass::getQuestion);
    }
}
