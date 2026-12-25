package com.finora.service;

import com.finora.dto.FynAskDtos.FynAnswer;
import com.finora.dto.FynAskDtos.FynAskRequest;
import com.finora.dto.FynAskDtos.FynAskResponse;
import com.finora.dto.FynAskDtos.FynQuestion;
import com.finora.dto.FynAskDtos.Lookup;
import com.finora.entity.ChatConversation;
import com.finora.entity.ChatMessage;
import com.finora.exception.ApiException;
import com.finora.repository.ChatConversationRepository;
import com.finora.repository.ChatMessageRepository;
import com.finora.service.FynCoverage.CoverageStatus;
import com.finora.util.MonthParam;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.time.YearMonth;
import java.util.List;
import java.util.UUID;

/** Answers a question the person tapped: no AI, no cost, never counted towards the Free limit. The question's
 *  words are the server's, so all an app can put in a chat here is a category name. */
@Service
public class FynAskService {

    private final FynSpendingLookup spending;
    private final FynBudgetsLookup budgets;
    private final FynBalanceLookup balance;
    private final FynQuestions questions;
    private final ChatConversationRepository conversations;
    private final ChatMessageRepository messages;
    private final TransactionTemplate transaction;

    FynAskService(FynSpendingLookup spending, FynBudgetsLookup budgets, FynBalanceLookup balance, FynQuestions questions,
                  ChatConversationRepository conversations, ChatMessageRepository messages,
                  PlatformTransactionManager transactionManager) {
        this.spending = spending;
        this.budgets = budgets;
        this.balance = balance;
        this.questions = questions;
        this.conversations = conversations;
        this.messages = messages;
        this.transaction = new TransactionTemplate(transactionManager);
    }

    /** Saves nothing unless there is an answer to save. */
    public FynAskResponse ask(UUID userId, FynAskRequest request) {
        ChatConversation chat = request.conversationId() == null ? null
                : conversations.findByIdAndUserId(request.conversationId(), userId)
                        .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "No such conversation."));
        Lookup lookup = request.lookup();
        boolean aboutMonths = lookup == Lookup.SPENDING;
        List<String> categories = !aboutMonths || request.categories() == null ? List.of()
                : request.categories().stream().map(String::trim).toList();
        YearMonth from = aboutMonths ? month(request.from()) : null;
        YearMonth to = aboutMonths ? month(request.to()) : null;
        if (aboutMonths) {
            if (from == null) from = to != null ? to : spending.reportingMonth(userId);
            if (to == null) to = from;
            if (from.isAfter(to)) {
                YearMonth swap = from;
                from = to;
                to = swap;
            }
        }
        FynQuestion question = FynQuestions.of(lookup, categories, from, to);
        // Made before the lookup runs: a chat is read in the order of these times, and two rows made one
        // after the other can have the same one.
        ChatMessage asked = tapped(ChatMessage.ROLE_USER, question.text());

        FynLookupResult result = switch (lookup) {
            case SPENDING -> spending.answer(userId, categories, from, to);
            case BUDGETS -> budgets.answer(userId);
            case BALANCE -> balance.answer(userId);
        };
        FynAnswer answer = answerOf(result);
        List<FynQuestion> next = questions.after(userId, lookup, categories, from, to);
        ChatMessage replied = tapped(ChatMessage.ROLE_ASSISTANT, replyOf(result, answer));
        replied.setAnswerJson(FynAnswerJson.write(answer));
        String title = FynChatOrchestrationService.deriveTitle(
                result.card() != null ? result.card().title() : question.text());

        transaction.executeWithoutResult(status -> save(userId, chat, title, asked, replied));
        return new FynAskResponse(replied.getConversationId(), replied.getId(), question.text(), replied.getContent(),
                answer, next);
    }

    private void save(UUID userId, ChatConversation chat, String title, ChatMessage asked, ChatMessage replied) {
        ChatConversation into = chat;
        if (into == null) {
            into = new ChatConversation();
            into.setUserId(userId);
        }
        if (into.getTitle() == null) into.setTitle(title);
        into.setUpdatedAt(Instant.now());
        UUID id = conversations.save(into).getId();
        asked.setConversationId(id);
        replied.setConversationId(id);
        messages.save(asked);
        messages.save(replied);
    }

    private static FynAnswer answerOf(FynLookupResult result) {
        FynCard card = result.card();
        if (card == null) return new FynAnswer(result.sentence(), null, false, List.of());
        FynCoverage coverage = card.coverage();
        String note = result.sentence().equals(coverage.note()) ? null : coverage.note();
        return new FynAnswer(result.sentence(), note, coverage.offerStatement(), List.of(card));
    }

    /** What an app without cards shows. That a month is complete needs no saying there; what is missing does. */
    private static String replyOf(FynLookupResult result, FynAnswer answer) {
        boolean complete = result.card() != null && result.card().coverage().status() == CoverageStatus.COMPLETE;
        return answer.note() == null || complete ? answer.sentence() : answer.sentence() + " " + answer.note();
    }

    private static ChatMessage tapped(String role, String content) {
        ChatMessage message = new ChatMessage();
        message.setRole(role);
        message.setContent(content);
        message.setOutcome(ChatMessage.OUTCOME_TAPPED);
        return message;
    }

    private static YearMonth month(String value) {
        return value == null ? null : YearMonth.parse(MonthParam.requestMonth(value));
    }
}
