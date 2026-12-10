package com.finora.service;

import com.finora.exception.ApiException;
import com.finora.repository.UsedPhoneProofRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;

/**
 * Makes each phone verification usable once (FYN-09). A flow spends the proof at the moment it
 * succeeds, inside its own transaction, so a flow that refuses after checking the phone (a weak new
 * password, say) leaves the proof unspent and the customer can try again without a new code; the
 * web and admin reset screens send the same token again for exactly that.
 */
@Component
public class UsedPhoneProofs {

    /** Longer than any token could still pass FirebasePhoneVerificationProvider's own age check. */
    static final Duration KEEP_FOR = Duration.ofHours(1);

    static final String ALREADY_USED_MESSAGE =
            "This phone verification has already been used. Please verify your phone number again.";

    private final UsedPhoneProofRepository repository;
    private final Clock clock;

    @org.springframework.beans.factory.annotation.Autowired
    public UsedPhoneProofs(UsedPhoneProofRepository repository) {
        this(repository, Clock.systemUTC());
    }

    UsedPhoneProofs(UsedPhoneProofRepository repository, Clock clock) {
        this.repository = repository;
        this.clock = clock;
    }

    /**
     * Joins the caller's transaction (MANDATORY: spending outside one would commit at once and
     * survive the caller's own failure). Throws 401 if the proof was already used.
     *
     * <p>noRollbackFor: without it, the refusal would mark the caller's whole transaction
     * rollback-only, and callers that keep their own writes when they refuse (PasswordChangeService
     * counts a failed attempt) would fail at commit instead.
     */
    @Transactional(propagation = Propagation.MANDATORY, noRollbackFor = ApiException.class)
    public void spend(String proofKey) {
        Instant now = clock.instant();
        repository.deleteUsedBefore(now.minus(KEEP_FOR));
        if (repository.insertIfAbsent(proofKey, now).isEmpty()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, ALREADY_USED_MESSAGE);
        }
    }
}
