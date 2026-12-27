package com.finora.imports;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.dto.ImportDto.StagedAccountSection;
import com.finora.dto.ImportDto.StagedRow;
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
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;

/**
 * Keeps a person's unfinished answers with the import they belong to (V397), so leaving the check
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
            sessions.getOwnedSession(userId, sessionId);
            throw new ApiException(ErrorCode.IMPORT_ANSWERS_CHANGED);
        }
        return answers.revision() + 1;
    }

    /** The saved answers, or null when there are none or they cannot be read. Opening an import must
     *  not fail over them: without them the page starts as it did before they existed. */
    public ReviewAnswers read(ImportSession session) {
        if (session.getReviewAnswersEnc() == null) return null;
        try {
            String json = encryptor.decrypt(session.getUserId(), context(session.getId()), session.getReviewAnswersEnc());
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

    List<List<StagedRow>> rowsBySection(ImportSession session) {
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
        return "import_sessions.review_answers_enc:" + sessionId;
    }
}
