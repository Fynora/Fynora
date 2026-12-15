package com.finora.imports.passwords;

import com.finora.config.RateLimiter;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.pdf.StatementPdfChecks;
import com.finora.service.HeldStatementService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.util.UUID;

/**
 * The customer adds the password of a locked statement held for review (owner's decisions,
 * 2026-12-15): kept for that review only, deleted when it ends.
 *
 * <p>In this order, so a guess costs nothing and a slow check holds no lock:
 * <ol>
 *   <li>a try is reserved against the account and against the statement -- both, so neither many
 *       accounts on one statement nor one account across many statements can guess freely; a
 *       password that works gives both back, so only guessing is counted;</li>
 *   <li>the hold the job leads to is found and its stored file read
 *       ({@link HeldStatementService#passwordTargetFor}): not the caller's job is 404, a statement not
 *       waiting for a password is 409;</li>
 *   <li>the password is tried on that file, outside any transaction;</li>
 *   <li>it is kept under the review lock, where everything is checked again
 *       ({@link HeldStatementService#keepCustomerPassword}).</li>
 * </ol>
 * The password is never logged, returned or put in an error.
 */
@Service
public class HeldStatementPasswordService {

    /** Longer than any bank's statement password; refused before it reaches the PDF reader. */
    static final int MAX_LENGTH = 128;

    private final HeldStatementService heldStatementService;
    private final StatementPdfChecks pdf;
    private final RateLimiter perAccount;
    private final RateLimiter perStatement;

    public HeldStatementPasswordService(HeldStatementService heldStatementService, StatementPdfChecks pdf,
                                        StringRedisTemplate redisTemplate,
                                        @Value("${app.rate-limit.held-password.max:5}") int max,
                                        @Value("${app.rate-limit.held-password.window-seconds:900}") int window) {
        this.heldStatementService = heldStatementService;
        this.pdf = pdf;
        this.perAccount = new RateLimiter(max, window, "held-password-account", redisTemplate);
        this.perStatement = new RateLimiter(max, window, "held-password-statement", redisTemplate);
    }

    public HeldStatementService.PasswordOutcome add(UUID userId, UUID jobId, String password) {
        if (password == null || password.isEmpty()) {
            throw new ApiException(ErrorCode.IMPORT_PDF_PASSWORD_REQUIRED);
        }
        String accountKey = userId.toString();
        String accountSlot = perAccount.reserve(accountKey);
        if (accountSlot == null) throw new ApiException(ErrorCode.IMPORT_HELD_PASSWORD_BLOCKED);
        // Only a password that does not open the file is counted; every other ending -- it works, the
        // job is not theirs, the statement is not waiting, storage or the reader failed -- gives the
        // try back.
        boolean guessed = false;
        try {
            HeldStatementService.PasswordTarget target = heldStatementService.passwordTargetFor(userId, jobId);
            String statementKey = target.heldId();
            String statementSlot = perStatement.reserve(statementKey);
            if (statementSlot == null) throw new ApiException(ErrorCode.IMPORT_HELD_PASSWORD_BLOCKED);
            try {
                boolean opens;
                try {
                    opens = password.length() <= MAX_LENGTH && pdf.opensWith(target.content(), password);
                } catch (com.finora.reader.StatementReaderUnavailableException e) {
                    throw new ApiException(ErrorCode.IMPORT_SYSTEM_BUSY);
                }
                if (!opens) {
                    guessed = true;
                    throw new ApiException(ErrorCode.IMPORT_PDF_PASSWORD_INVALID);
                }
            } finally {
                if (!guessed) perStatement.refund(statementKey, statementSlot);
            }
            return heldStatementService.keepCustomerPassword(userId, target.heldId(), password);
        } finally {
            if (!guessed) perAccount.refund(accountKey, accountSlot);
        }
    }
}
