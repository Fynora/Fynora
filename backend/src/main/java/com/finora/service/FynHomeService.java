package com.finora.service;

import com.finora.dto.FynAskDtos.FynHome;
import com.finora.dto.FynAskDtos.FynTyped;
import com.finora.dto.FynAskDtos.TypedState;
import com.finora.dto.LookAtRowDto;
import com.finora.people.PeopleSuggestions;
import com.finora.repository.AccountRepository;
import org.springframework.stereotype.Service;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/** Fyn's opening screen in one call. Uses no AI. */
@Service
public class FynHomeService {

    private static final int CHECKS_SHOWN = 3;
    /** Everything Insights can show: an app that has this screen has the ones for its rows. */
    private static final Set<String> ALL_ROWS = allRows();

    private final AiInsightService insights;
    private final FynCoverageReader coverageReader;
    private final AccountRepository accounts;
    private final FynQuestions questions;
    private final FynChatOrchestrationService typedChat;
    private final FynAvailabilityGuard guard;
    private final FeatureFlagService featureFlags;

    FynHomeService(AiInsightService insights, FynCoverageReader coverageReader, AccountRepository accounts,
                   FynQuestions questions, FynChatOrchestrationService typedChat, FynAvailabilityGuard guard,
                   FeatureFlagService featureFlags) {
        this.insights = insights;
        this.coverageReader = coverageReader;
        this.accounts = accounts;
        this.questions = questions;
        this.typedChat = typedChat;
        this.guard = guard;
        this.featureFlags = featureFlags;
    }

    public FynHome home(UUID userId) {
        List<LookAtRowDto> checks = insights.lookAt(userId, null, ALL_ROWS).rows();
        String covered = coverageReader.covered(userId);
        boolean hasRecords = !accounts.findByUserId(userId).isEmpty();
        return new FynHome(hasRecords, checks.stream().limit(CHECKS_SHOWN).toList(), checks.size(), covered,
                questions.ready(userId), typed(userId));
    }

    /** Asked to agree only when that is all that is in the way, and only once typed questions get cards. */
    private FynTyped typed(UUID userId) {
        FynTyped typed = typedChat.typed(userId);
        boolean ask = typed.state() == TypedState.READY && featureFlags.isEnabled(FynTypedAnswerService.FLAG)
                && !guard.noticeAgreed(userId);
        return ask ? new FynTyped(TypedState.AGREE_FIRST, typed.left(), typed.limit()) : typed;
    }

    private static Set<String> allRows() {
        Set<String> rows = new HashSet<>(LookAtService.FINDINGS);
        rows.addAll(PeopleSuggestions.ASKED_FOR);
        rows.add(LookAtService.PAGE_V2);
        return Set.copyOf(rows);
    }
}
