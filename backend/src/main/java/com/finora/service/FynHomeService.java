package com.finora.service;

import com.finora.dto.FynAskDtos.FynHome;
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

    FynHomeService(AiInsightService insights, FynCoverageReader coverageReader, AccountRepository accounts,
                   FynQuestions questions, FynChatOrchestrationService typedChat) {
        this.insights = insights;
        this.coverageReader = coverageReader;
        this.accounts = accounts;
        this.questions = questions;
        this.typedChat = typedChat;
    }

    public FynHome home(UUID userId) {
        List<LookAtRowDto> checks = insights.lookAt(userId, null, ALL_ROWS).rows();
        String covered = coverageReader.covered(userId);
        boolean hasRecords = !accounts.findByUserId(userId).isEmpty();
        return new FynHome(hasRecords, checks.stream().limit(CHECKS_SHOWN).toList(), checks.size(), covered,
                questions.ready(userId), typedChat.typed(userId));
    }

    private static Set<String> allRows() {
        Set<String> rows = new HashSet<>(LookAtService.FINDINGS);
        rows.addAll(PeopleSuggestions.ASKED_FOR);
        rows.add(LookAtService.PAGE_V2);
        return Set.copyOf(rows);
    }
}
