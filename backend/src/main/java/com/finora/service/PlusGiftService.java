package com.finora.service;

import com.finora.dto.BillingDtos.GiftSurface;
import com.finora.dto.BillingDtos.PlusGiftLetterDto;
import com.finora.dto.PlusGiftDtos.PlusGiftStateDto;
import com.finora.entity.Plan;
import com.finora.entity.ReferralGrant;
import com.finora.entity.Subscription;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.notification.api.NotificationRequest;
import com.finora.notification.api.NotificationService;
import com.finora.notification.domain.NotificationCategory;
import com.finora.notification.domain.NotificationChannel;
import com.finora.notification.domain.NotificationPriority;
import com.finora.notification.domain.NotificationType;
import com.finora.repository.PlanRepository;
import com.finora.repository.ReferralGrantRepository;
import com.finora.repository.SubscriptionRepository;
import com.finora.repository.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.OptionalInt;
import java.util.Set;
import java.util.UUID;
import java.util.stream.IntStream;

/**
 * Admin "Gift Plus": a free stretch of Plus an admin gives one customer, ending on its own.
 *
 * <p>Stored as a {@link ReferralGrant} with source {@link ReferralGrant#SOURCE_ADMIN_GIFT}, written
 * straight to ACTIVE with its own end date (V358). That one row is all it takes:
 * EntitlementService counts it as the customer's plan, the admin Users list shows it, and
 * ReferralGrantSweepService expires it once the end date passes -- and EntitlementService already
 * stops counting it at that instant, before the sweep's next hourly run.
 *
 * <p>The gift and its email are two separate admin actions, so each is its own decision. The gift
 * also queues a push (PLUS_GIFT_GRANTED) in its own transaction, so the customer's phone hears
 * about it the moment it is given -- or not at all if the gift rolls back.
 */
@Service
public class PlusGiftService {

    private static final Logger log = LoggerFactory.getLogger(PlusGiftService.class);

    /** Months are counted on the India calendar, the same zone as every customer-facing date. */
    static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    public static final int MIN_MONTHS = 1;
    public static final int MAX_MONTHS = 12;

    private final ReferralGrantRepository grantRepository;
    private final SubscriptionRepository subscriptionRepository;
    private final PlanRepository planRepository;
    private final UserRepository userRepository;
    private final AuditService auditService;
    private final EmailProvider emailProvider;
    private final NotificationService notificationService;
    private final TransactionTemplate transactionTemplate;
    private final Clock clock;

    @Autowired
    public PlusGiftService(ReferralGrantRepository grantRepository, SubscriptionRepository subscriptionRepository,
                           PlanRepository planRepository, UserRepository userRepository, AuditService auditService,
                           EmailProvider emailProvider, NotificationService notificationService,
                           PlatformTransactionManager transactionManager) {
        this(grantRepository, subscriptionRepository, planRepository, userRepository, auditService, emailProvider,
                notificationService, transactionManager, Clock.systemUTC());
    }

    PlusGiftService(ReferralGrantRepository grantRepository, SubscriptionRepository subscriptionRepository,
                    PlanRepository planRepository, UserRepository userRepository, AuditService auditService,
                    EmailProvider emailProvider, NotificationService notificationService,
                    PlatformTransactionManager transactionManager, Clock clock) {
        this.grantRepository = grantRepository;
        this.subscriptionRepository = subscriptionRepository;
        this.planRepository = planRepository;
        this.userRepository = userRepository;
        this.auditService = auditService;
        this.emailProvider = emailProvider;
        this.notificationService = notificationService;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
        this.clock = clock;
    }

    /** What the admin user page shows: the most recent gift and whether a new one can be given. */
    @Transactional(readOnly = true)
    public PlusGiftStateDto state(UUID userId) {
        User user = requireUser(userId);
        return stateOf(user, Instant.now(clock));
    }

    @Transactional
    public PlusGiftStateDto grant(UUID userId, int months, String reason, UUID actingAdminId) {
        if (months < MIN_MONTHS || months > MAX_MONTHS) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                    "A gift runs for " + MIN_MONTHS + " to " + MAX_MONTHS + " months.");
        }
        User user = requireUser(userId);
        Instant now = Instant.now(clock);
        String blocked = blockedReason(user, now);
        if (blocked != null) {
            throw new ApiException(HttpStatus.CONFLICT, blocked);
        }

        // An ACTIVE row whose end date has passed but the hourly sweep has not reached yet would
        // trip idx_referral_grants_one_active_per_user. Expire it here exactly as the sweep would.
        grantRepository.findByUserIdAndStatus(userId, ReferralGrant.STATUS_ACTIVE)
                .filter(g -> g.getExpiresAt() != null && !g.getExpiresAt().isAfter(now))
                .ifPresent(g -> {
                    g.setStatus(ReferralGrant.STATUS_EXPIRED);
                    g.setUpdatedAt(now);
                    grantRepository.saveAndFlush(g);
                });

        ReferralGrant gift = new ReferralGrant();
        gift.setUserId(userId);
        gift.setTier(ReferralGrant.TIER_PLUS);
        gift.setStatus(ReferralGrant.STATUS_ACTIVE);
        gift.setSource(ReferralGrant.SOURCE_ADMIN_GIFT);
        gift.setGrantedBy(actingAdminId);
        gift.setActivatedAt(now);
        gift.setExpiresAt(endOf(now, months));
        gift.setUpdatedAt(now);
        grantRepository.saveAndFlush(gift);

        auditService.record(userId, "PLUS_GIFT_GRANTED", "ReferralGrant", gift.getId(), Map.of(
                "months", months,
                "expiresAt", gift.getExpiresAt().toString(),
                "reason", reason,
                "actorId", actingAdminId.toString()));

        // Joins this transaction (NotificationService.request is the outbox): queued only if the
        // gift commits, and it never fails the gift. PUSH only; the email is the admin's own choice.
        // FINANCIAL, like REFERRAL_GRANT_ACTIVATED, so the customer's own switch for it is honoured.
        notificationService.request(NotificationRequest.of(
                userId,
                NotificationType.PLUS_GIFT_GRANTED,
                NotificationCategory.FINANCIAL,
                NotificationPriority.NORMAL,
                "PLUS_GIFT_GRANTED_" + gift.getId(),
                Set.of(NotificationChannel.PUSH),
                Map.of("length", months == 1 ? "1 month" : months + " months",
                        "endsAt", ReferralGrantSweepService.EXPIRY_DATE_FORMAT.format(gift.getExpiresAt()))));
        return stateOf(user, now);
    }

    /**
     * Sends the gift email for the customer's current gift, once. No transaction is open across
     * the provider call (the BH-016 discipline BillingCheckoutService's gateway calls follow): the
     * send is claimed first in its own short transaction, then sent, then recorded -- or the claim
     * is given back if the send failed, so the admin can try again.
     */
    public PlusGiftStateDto sendEmail(UUID userId, UUID actingAdminId) {
        Instant now = Instant.now(clock);
        Instant claimedAt = now.truncatedTo(ChronoUnit.MICROS);
        ReferralGrant gift = transactionTemplate.execute(status -> {
            User user = requireUser(userId);
            if (!User.STATUS_ACTIVE.equals(user.getStatus())) {
                throw new ApiException(HttpStatus.CONFLICT, "This account is not active.");
            }
            ReferralGrant current = currentGift(userId, now);
            if (current == null) {
                throw new ApiException(HttpStatus.CONFLICT, "This customer has no running gift to email about.");
            }
            if (grantRepository.claimGiftEmail(current.getId(), claimedAt) == 0) {
                throw new ApiException(HttpStatus.CONFLICT, "The gift email has already been sent.");
            }
            return current;
        });

        User user = userRepository.findById(userId).orElseThrow();
        EmailResult result;
        try {
            result = emailProvider.sendPlusGiftEmail(user.getEmail(), firstName(user.getFullName()),
                    monthsOf(gift), gift.getExpiresAt());
        } catch (RuntimeException e) {
            log.error("Plus gift email failed for user {}", userId, e);
            result = EmailResult.failure(ProviderType.RESEND, e.getClass().getSimpleName());
        }

        if (!result.success()) {
            transactionTemplate.executeWithoutResult(status ->
                    grantRepository.releaseGiftEmailClaim(gift.getId(), claimedAt));
            throw new ApiException(HttpStatus.BAD_GATEWAY,
                    "The email could not be sent: " + result.failureReason() + ". Nothing was recorded; try again.");
        }

        EmailResult sent = result;
        transactionTemplate.executeWithoutResult(status ->
                auditService.record(userId, "PLUS_GIFT_EMAIL_SENT", "ReferralGrant", gift.getId(), Map.of(
                        "providerMessageId", sent.providerMessageId() == null ? "" : sent.providerMessageId(),
                        "actorId", actingAdminId.toString())));
        return transactionTemplate.execute(status -> stateOf(requireUser(userId), Instant.now(clock)));
    }

    /** End of a gift given at {@code start} for {@code months}: the same clock time, that many
     *  calendar months later on the India calendar (5 Dec 2026 + 3 months = 5 Mar 2027). */
    static Instant endOf(Instant start, int months) {
        return start.atZone(ZONE).plusMonths(months).toInstant();
    }

    /** The gift's length in months, as given: endOf's inverse. Not ChronoUnit.MONTHS.between, which
     *  reads a 31 Jan to 28 Feb gift (endOf's clamp to the month's last day) as 0 months. */
    static int monthsOf(ReferralGrant gift) {
        return wholeMonths(gift).orElseThrow(() ->
                new IllegalStateException("Gift " + gift.getId() + " does not run a whole number of months."));
    }

    private static OptionalInt wholeMonths(ReferralGrant gift) {
        return IntStream.rangeClosed(MIN_MONTHS, MAX_MONTHS)
                .filter(months -> endOf(gift.getActivatedAt(), months).equals(gift.getExpiresAt()))
                .findFirst();
    }

    /** What the web and phone apps need to open the gift's letter, or null when there is no gift to
     *  show. A gift of an odd length (its end changed by hand in the database) gets no letter rather
     *  than failing the subscription page that carries this. */
    static PlusGiftLetterDto letterOf(ReferralGrant grant) {
        if (grant == null || !grant.isAdminGift()) return null;
        OptionalInt months = wholeMonths(grant);
        if (months.isEmpty()) return null;
        return new PlusGiftLetterDto(grant.getId(), months.getAsInt(), grant.getExpiresAt(),
                grant.getGiftSeenWebAt() != null, grant.getGiftSeenPhoneAt() != null);
    }

    /** The letter opened in this app. Safe to repeat: the first time is kept. */
    @Transactional
    public void markSeen(UUID userId, UUID giftId, GiftSurface surface) {
        Instant now = Instant.now(clock);
        int changed = switch (surface) {
            case WEB -> grantRepository.markGiftSeenOnWeb(giftId, userId, now);
            case PHONE -> grantRepository.markGiftSeenOnPhone(giftId, userId, now);
        };
        if (changed == 0 && grantRepository.findById(giftId)
                .filter(g -> g.isAdminGift() && userId.equals(g.getUserId())).isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Gift not found.");
        }
    }

    private PlusGiftStateDto stateOf(User user, Instant now) {
        ReferralGrant latest = grantRepository
                .findFirstByUserIdAndSourceOrderByCreatedAtDesc(user.getId(), ReferralGrant.SOURCE_ADMIN_GIFT)
                .orElse(null);
        boolean running = latest != null && isRunning(latest, now);
        return new PlusGiftStateDto(
                latest == null ? null : latest.getId(),
                running,
                latest == null ? null : latest.getActivatedAt(),
                latest == null ? null : latest.getExpiresAt(),
                latest == null ? null : latest.getGiftEmailSentAt(),
                blockedReason(user, now));
    }

    /** Why a new gift cannot be given right now, or null when it can. */
    private String blockedReason(User user, Instant now) {
        if (!User.SCOPE_USER.equals(user.getAccountScope())) {
            // Customers only, as AdminUserService.purge: the portal hides Gift Plus on an admin
            // account, and this makes a direct call agree.
            return "Plus can only be gifted to a customer account.";
        }
        if (!User.STATUS_ACTIVE.equals(user.getStatus())) {
            return "This account is not active.";
        }
        // PAUSED counts here though EntitlementService treats it as Free: a paused Plus customer
        // keeps their subscription, and a gift on top would show their Billing page as "Paused"
        // while they in fact have Plus, then charge them on resume while the gift still runs.
        // PAST_DUE counts too: it keeps Plus while its payment is retried (EntitlementService).
        Subscription sub = subscriptionRepository.findByUserIdAndStatusIn(user.getId(),
                List.of(Subscription.STATUS_ACTIVE, Subscription.STATUS_TRIAL, Subscription.STATUS_PAUSED,
                        Subscription.STATUS_PAST_DUE))
                .orElse(null);
        String realPlan = sub == null ? null : planRepository.findById(sub.getPlanId()).map(Plan::getCode).orElse(null);
        if (sub != null && ReferralGrant.tierRank(realPlan) >= ReferralGrant.tierRank(ReferralGrant.TIER_PLUS)) {
            String planName = "PREMIUM".equals(realPlan) ? "Premium" : "Plus";
            return Subscription.STATUS_PAUSED.equals(sub.getStatus())
                    ? "This customer's " + planName + " subscription is paused."
                    : "This customer already has " + planName + " on their subscription.";
        }
        ReferralGrant active = grantRepository.findByUserIdAndStatus(user.getId(), ReferralGrant.STATUS_ACTIVE)
                .filter(g -> isRunning(g, now))
                .orElse(null);
        if (active != null) {
            return active.isAdminGift()
                    ? "This customer already has a gift of Plus running."
                    : "This customer already has a free month from referrals running.";
        }
        return null;
    }

    private ReferralGrant currentGift(UUID userId, Instant now) {
        return grantRepository.findByUserIdAndStatus(userId, ReferralGrant.STATUS_ACTIVE)
                .filter(ReferralGrant::isAdminGift)
                .filter(g -> isRunning(g, now))
                .orElse(null);
    }

    private static boolean isRunning(ReferralGrant g, Instant now) {
        return ReferralGrant.STATUS_ACTIVE.equals(g.getStatus())
                && g.getExpiresAt() != null && g.getExpiresAt().isAfter(now);
    }

    private User requireUser(UUID userId) {
        return userRepository.findById(userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "User not found."));
    }

    static String firstName(String fullName) {
        if (fullName == null || fullName.isBlank()) return null;
        return fullName.trim().split("\\s+")[0];
    }
}
