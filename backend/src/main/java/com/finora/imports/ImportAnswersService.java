package com.finora.imports;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.dto.ImportDto.DetectedAccountInfo;
import com.finora.dto.ImportDto.FreePlanLimitNotice;
import com.finora.dto.ImportDto.ImportSessionSummaryDto;
import com.finora.dto.ImportDto.StagedAccountSection;
import com.finora.dto.ImportDto.StagedRow;
import com.finora.dto.ImportDto.StagingResponse;
import com.finora.dto.ReviewAnswersDto.NewAccountAnswers;
import com.finora.dto.ReviewAnswersDto.ReviewAnswers;
import com.finora.dto.ReviewAnswersDto.RowAnswer;
import com.finora.dto.ReviewAnswersDto.SectionAnswers;
import com.finora.entity.ImportSession;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.ImportSessionRepository;
import com.finora.security.crypto.EncryptionException;
import com.finora.security.crypto.RowEncryptor;
import com.finora.util.BankRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * Keeps a person's unfinished answers with the import they belong to (V398), so leaving the check
 * screen does not lose them.
 *
 * <p>Nothing here decides what is added: confirm reads its own request and never these.
 *
 * <p>Encrypted directly rather than with {@code @EncryptedCopyOf}, which always keeps a readable
 * column beside the encrypted one.
 */
@Service
public class ImportAnswersService {

    private static final Logger log = LoggerFactory.getLogger(ImportAnswersService.class);

    private static final int MAX_TEXT = 200;
    private static final int MAX_JSON = 2_000_000;
    private static final Set<String> DECISIONS = Set.of("import", "skip");
    private static final Set<String> ACCOUNT_CHOICES = Set.of("existing", "new");

    private final ImportSessionService sessions;
    private final ImportSessionRepository repository;
    private final RowEncryptor encryptor;
    private final ImportService importService;
    private final ObjectMapper objectMapper;

    public ImportAnswersService(ImportSessionService sessions, ImportSessionRepository repository,
                                RowEncryptor encryptor, ImportService importService, ObjectMapper objectMapper) {
        this.sessions = sessions;
        this.repository = repository;
        this.encryptor = encryptor;
        this.importService = importService;
        this.objectMapper = objectMapper;
    }

    /** @return the new revision, to send with the next save */
    @Transactional
    public int save(UUID userId, UUID sessionId, ReviewAnswers answers) {
        ImportSession session = sessions.getOwnedSession(userId, sessionId);
        if (!sessions.sessionsBlockedByTrustReview(List.of(sessionId)).isEmpty()) {
            throw new ApiException(ErrorCode.IMPORT_SESSION_HELD_FOR_REVIEW);
        }
        requireFits(answers, rowsBySection(session));
        String json = write(answers);
        if (json.length() > MAX_JSON) throw doesNotFit();
        // One guarded update, so two tabs saving at once cannot both succeed.
        int updated = repository.saveAnswers(sessionId, userId,
                encryptor.encrypt(userId, context(sessionId), json), answers.revision());
        if (updated == 0) {
            // Added or expired since the read above says so itself; otherwise the revision was old.
            ImportSession current = sessions.getOwnedSession(userId, sessionId);
            if (alreadySaved(current, answers)) return current.getReviewAnswersRevision();
            throw new ApiException(ErrorCode.IMPORT_ANSWERS_CHANGED);
        }
        return answers.revision() + 1;
    }

    /** Whether this very save is the last one stored: its reply was lost and the page sent it again.
     *  Nobody else changed anything, so it is not a clash. */
    private boolean alreadySaved(ImportSession current, ReviewAnswers sent) {
        int next = sent.revision() + 1;
        return current.getReviewAnswersRevision() == next
                && new ReviewAnswers(next, sent.latestMonthOnly(), sent.claimHolder(), sent.sections()).equals(read(current));
    }

    /** The saved answers, or null when there are none or they cannot be read. Opening an import must
     *  not fail over them: without them the page starts as it did before they existed. */
    public ReviewAnswers read(ImportSession session) {
        if (session.getEncryptedReviewAnswers() == null) return null;
        try {
            String json = encryptor.decrypt(session.getUserId(), context(session.getId()), session.getEncryptedReviewAnswers());
            ReviewAnswers stored = objectMapper.readValue(json, ReviewAnswers.class);
            return new ReviewAnswers(session.getReviewAnswersRevision(), stored.latestMonthOnly(),
                    stored.claimHolder(), stored.sections());
        } catch (EncryptionException | JsonProcessingException e) {
            // The type only: a JSON error's message can quote the text it failed on.
            log.warn("Could not read the saved answers of import session {}: {}", session.getId(),
                    e.getClass().getSimpleName());
            return null;
        }
    }

    /** One line of "your unfinished imports": enough to recognise the statement and see what is left. */
    public ImportSessionSummaryDto summary(ImportSession session) {
        boolean multi = ImportSession.KIND_MULTI_ACCOUNT.equals(session.getSessionKind());
        List<StagedAccountSection> sections = multi ? sessions.readSections(session) : null;
        List<List<StagedRow>> rows = multi ? sections.stream().map(StagedAccountSection::rows).toList()
                : List.of(sessions.readStagedRows(session));
        List<DetectedAccountInfo> detected = (multi ? sections.stream().map(StagedAccountSection::detectedAccount)
                : Stream.ofNullable(sessions.readDetectedAccount(session))).filter(Objects::nonNull).toList();
        return new ImportSessionSummaryDto(session.getId(), session.getFileName(),
                rows.stream().mapToInt(List::size).sum(), session.getCreatedAt(), session.getExpiresAt(), multi,
                theSameForAll(detected, ImportAnswersService::knownBankName),
                theSameForAll(detected, DetectedAccountInfo::suggestedAccountType),
                detected.stream().map(DetectedAccountInfo::statementPeriodStart).filter(Objects::nonNull)
                        .min(Comparator.naturalOrder()).orElse(null),
                detected.stream().map(DetectedAccountInfo::statementPeriodEnd).filter(Objects::nonNull)
                        .max(Comparator.naturalOrder()).orElse(null),
                openQuestions(session, rows, read(session)));
    }

    private static String knownBankName(DetectedAccountInfo detected) {
        return detected.bank() == null || BankRegistry.UNKNOWN_ID.equals(detected.bank().id()) ? null
                : detected.bank().officialName();
    }

    private static String theSameForAll(List<DetectedAccountInfo> detected, Function<DetectedAccountInfo, String> value) {
        List<String> values = detected.stream().map(value).distinct().toList();
        return values.size() == 1 ? values.get(0) : null;
    }

    private int openQuestions(ImportSession session, List<List<StagedRow>> rows, ReviewAnswers answers) {
        // The data export also lists imports already added, where nothing is left to answer.
        if (!ImportSession.STATUS_STAGED.equals(session.getStatus())) return 0;
        Predicate<StagedRow> asked = row -> row.duplicateMatch() != null;
        if (answers != null && answers.latestMonthOnly()) asked = asked.and(inTheOfferedMonth(session, rows));
        int open = 0;
        for (int i = 0; i < rows.size(); i++) {
            Set<Integer> answered = answers == null || answers.sections().get(i).rows() == null ? Set.of()
                    : answers.sections().get(i).rows().stream().filter(r -> r.decision() != null)
                            .map(RowAnswer::position).collect(Collectors.toSet());
            for (int position = 0; position < rows.get(i).size(); position++) {
                if (asked.test(rows.get(i).get(position)) && !answered.contains(position)) open++;
            }
        }
        return open;
    }

    /** The month the Free plan offers. Every row when there is no such offer any more (an upgrade): the
     *  page then shows the whole statement again. This form does not record the notice as shown. */
    private Predicate<StagedRow> inTheOfferedMonth(ImportSession session, List<List<StagedRow>> rows) {
        if (rows.size() != 1) return row -> true;
        FreePlanLimitNotice notice = importService.freePlanLimitNotice(session.getUserId(), new StagingResponse(
                rows.get(0), rows.get(0).size(), 0, sessions.readDetectedAccount(session), List.of()), null);
        if (notice == null || notice.latestMonthFrom() == null) return row -> true;
        return row -> row.date() != null && !row.date().isBefore(notice.latestMonthFrom())
                && !row.date().isAfter(notice.latestMonthTo());
    }

    private List<List<StagedRow>> rowsBySection(ImportSession session) {
        return ImportSession.KIND_MULTI_ACCOUNT.equals(session.getSessionKind())
                ? sessions.readSections(session).stream().map(StagedAccountSection::rows).toList()
                : List.of(sessions.readStagedRows(session));
    }

    private static void requireFits(ReviewAnswers answers, List<List<StagedRow>> statement) {
        if (answers.sections() == null || answers.sections().size() != statement.size()) throw doesNotFit();
        for (int i = 0; i < statement.size(); i++) requireFits(answers.sections().get(i), statement.get(i));
    }

    private static void requireFits(SectionAnswers section, List<StagedRow> rows) {
        if (section == null || section.accountChoice() == null || !ACCOUNT_CHOICES.contains(section.accountChoice())) {
            throw doesNotFit();
        }
        requireShort(section.amountOwed());
        NewAccountAnswers form = section.newAccount();
        if (form != null) {
            requireShort(form.name(), form.type(), form.openingBalance(), form.creditLimit(), form.dueDate(), form.bankId());
        }
        if (section.rows() == null) return;
        Set<Integer> seen = new HashSet<>();
        for (RowAnswer row : section.rows()) {
            if (row == null || row.position() < 0 || row.position() >= rows.size() || !seen.add(row.position())) {
                throw doesNotFit();
            }
            boolean decisionFits = row.decision() == null
                    || (DECISIONS.contains(row.decision()) && rows.get(row.position()).duplicateMatch() != null);
            if (!decisionFits) throw doesNotFit();
            requireShort(row.category());
        }
    }

    private static void requireShort(String... texts) {
        if (Stream.of(texts).anyMatch(t -> t != null && t.length() > MAX_TEXT)) throw doesNotFit();
    }

    private static ApiException doesNotFit() {
        return new ApiException(HttpStatus.BAD_REQUEST, "These answers don't match this statement.");
    }

    private String write(ReviewAnswers answers) {
        try {
            return objectMapper.writeValueAsString(answers);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Could not write import answers", e);
        }
    }

    private static String context(UUID sessionId) {
        return "import_sessions.encrypted_review_answers:" + sessionId;
    }
}
