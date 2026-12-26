package com.finora.service;

import com.finora.dto.FynAskDtos.FynQuestion;
import com.finora.dto.FynAskDtos.Lookup;
import com.finora.entity.AiAuditLog;
import com.finora.entity.Category;
import com.finora.entity.ChatConversation;
import com.finora.entity.ChatMessage;
import com.finora.exception.ApiException;
import com.finora.integrations.anthropic.LlmClient;
import com.finora.integrations.anthropic.LlmClient.LlmCompletion;
import com.finora.integrations.anthropic.LlmClient.LlmMessage;
import com.finora.integrations.anthropic.LlmClient.LlmRequest;
import com.finora.integrations.anthropic.LlmClient.ToolUse;
import com.finora.repository.AiAuditLogRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.ChatConversationRepository;
import com.finora.repository.ChatMessageRepository;
import com.finora.service.FynCard.Row;
import com.finora.service.FynCard.Shape;
import com.finora.service.FynCoverage.CoverageStatus;
import com.finora.service.FynTypedAnswerService.Result;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class FynTypedAnswerServiceTest {

    private static final YearMonth OCT = YearMonth.of(2026, 10);
    private static final YearMonth DEC = YearMonth.of(2026, 12);
    private static final String GOOD = "{total} went to {subject} in {period}. The largest was {name1}, at {amount1}.";

    private final UUID userId = UUID.randomUUID();
    private final UUID chatId = UUID.randomUUID();
    private final FynChatOrchestrationService chats = mock(FynChatOrchestrationService.class);
    private final FynSpendingLookup spending = mock(FynSpendingLookup.class);
    private final FynBudgetsLookup budgets = mock(FynBudgetsLookup.class);
    private final FynBalanceLookup balance = mock(FynBalanceLookup.class);
    private final FynQuestions questions = mock(FynQuestions.class);
    private final FynCoverageReader coverage = mock(FynCoverageReader.class);
    private final CategoryRepository categories = mock(CategoryRepository.class);
    private final ChatConversationRepository conversations = mock(ChatConversationRepository.class);
    private final ChatMessageRepository messages = mock(ChatMessageRepository.class);
    private final AiAuditLogRepository log = mock(AiAuditLogRepository.class);
    private final FynNameShields shields = mock(FynNameShields.class);
    private final LlmClient ai = mock(LlmClient.class);
    private final FynAvailabilityGuard guard = mock(FynAvailabilityGuard.class);
    private final ChatConversation chat = new ChatConversation();
    private final List<LlmRequest> sent = Collections.synchronizedList(new ArrayList<>());
    private FynTypedAnswerService service;

    @BeforeEach
    void setUp() {
        ReflectionTestUtils.setField(chat, "id", chatId);
        chat.setUserId(userId);
        when(chats.chatFor(userId, null)).thenReturn(chat);
        when(chats.chatFor(userId, chatId)).thenReturn(chat);
        when(messages.save(any())).thenAnswer(inv -> {
            ChatMessage m = inv.getArgument(0);
            if (m.getId() == null) ReflectionTestUtils.setField(m, "id", UUID.randomUUID());
            return m;
        });
        when(messages.findByConversationIdOrderByCreatedAtAsc(chatId)).thenReturn(List.of());
        when(shields.forUser(userId)).thenAnswer(inv -> new FynNameShield(List.of(), Set.of("Qzxal Korwati")));
        List<Category> own = List.of(category("Transport"), category("Groceries"), category("Dining"), category("Qzxal Korwati Rent"));
        when(categories.findByUserId(userId)).thenReturn(own);
        when(coverage.today(userId)).thenReturn(LocalDate.of(2026, 12, 25));
        when(coverage.monthsWithNothing(eq(userId), any(), any())).thenReturn(List.of());
        when(spending.reportingMonth(userId)).thenReturn(DEC);
        when(spending.answer(eq(userId), anyList(), any(), any())).thenAnswer(inv -> transport());
        when(questions.after(any(), any(), any(), any(), any())).thenReturn(List.of());
        when(questions.ready(userId)).thenReturn(List.of(ready("one"), ready("two"), ready("three")));
        when(guard.noticeAgreed(userId)).thenReturn(true);
        service = new FynTypedAnswerService(chats, spending, budgets, balance, questions, coverage, categories, conversations,
                messages, log, shields, ai, guard, mock(PlatformTransactionManager.class));
    }

    private static Category category(String name) {
        Category c = new Category();
        c.setName(name);
        return c;
    }

    private static FynQuestion ready(String text) {
        return new FynQuestion(text, Lookup.BALANCE, List.of(), null, null);
    }

    private static FynLookupResult transport() {
        return new FynLookupResult(true, "₹1,200 went to Transport in October 2026, in 4 payments.", new FynCard("SPENDING",
                "Transport in October 2026", "October 2026", Shape.MONTHS,
                List.of(Row.of("QZX CABS", new BigDecimal("900"), 3), Row.of("QZX METRO", new BigDecimal("300"), 1)), List.of(),
                Row.of("Total", new BigDecimal("1200"), 4), List.of(),
                new FynCoverage(CoverageStatus.STOPS_EARLY, "Your Synthetic Savings statement ends on 8 October.", null, true),
                LocalDate.of(2026, 12, 25)));
    }

    private static ToolUse look(Object categories, Object from, Object to) {
        return new ToolUse("t" + UUID.randomUUID(), "LOOK_UP_SPENDING", Map.of("categories", categories, "from", from, "to", to));
    }

    private static ToolUse none(String reason, List<String> categories) {
        return new ToolUse("t0", "NO_LOOKUP", Map.of("reason", reason, "categories", categories));
    }

    /** The AI picks these lookups, then writes this. */
    private void aiSays(List<ToolUse> uses, String sentence) {
        sent.clear();
        doAnswer(inv -> {
            LlmRequest request = inv.getArgument(0);
            sent.add(request);
            return request.tools().isEmpty()
                    ? new LlmCompletion(sentence, List.of(), "claude-haiku-4-5-20251001", 200, 30, "end_turn")
                    : new LlmCompletion(null, uses, "claude-haiku-4-5-20251001", 900, 40, "tool_use");
        }).when(ai).complete(any());
    }

    private Result ask(String message) {
        return service.answer(userId, null, message);
    }

    private List<ChatMessage> saved() {
        ArgumentCaptor<ChatMessage> rows = ArgumentCaptor.forClass(ChatMessage.class);
        verify(messages, org.mockito.Mockito.atLeastOnce()).save(rows.capture());
        return rows.getAllValues();
    }

    private ChatMessage reply() {
        return saved().stream().filter(m -> ChatMessage.ROLE_ASSISTANT.equals(m.getRole())).reduce((a, b) -> b).orElseThrow();
    }

    private String outcome() {
        return saved().stream().filter(m -> ChatMessage.ROLE_USER.equals(m.getRole())).reduce((a, b) -> b).orElseThrow().getOutcome();
    }

    // ------------------------------------------------------------------ an answer

    @Test
    void theServersFiguresInTheAisSentence_withTheCard() {
        aiSays(List.of(look(List.of("transport"), "10", "10")), GOOD);

        Result result = ask("transport in october?");

        verify(spending).answer(userId, List.of("Transport"), OCT, OCT);
        assertThat(result.answer().sentence()).isEqualTo("₹1,200 went to Transport in October 2026. The largest was QZX CABS, at ₹900.");
        assertThat(result.answer().note()).isEqualTo("Your Synthetic Savings statement ends on 8 October.");
        assertThat(result.answer().offerStatement()).isTrue();
        assertThat(result.answer().cards()).hasSize(1);
        assertThat(result.reply()).isEqualTo(result.answer().sentence() + " " + result.answer().note());
        assertThat(result.conversationId()).isEqualTo(chatId);
        assertThat(result.messageId()).isEqualTo(reply().getId());
        assertThat(reply().getContent()).isEqualTo(result.reply());
        assertThat(FynAnswerJson.read(reply().getAnswerJson())).isEqualTo(result.answer());
        assertThat(outcome()).as("it counts").isNull();
        assertThat(chat.getTitle()).isEqualTo("Transport in October 2026");
    }

    @Test
    void neitherCallNorTheLogHoldsAShopAnAccountOrAPerson() {
        aiSays(List.of(look(List.of("Transport"), "2026-10", "2026-10")), GOOD);

        ask("What did Qzxal Korwati and transport cost?");

        assertThat(sent).hasSize(2);
        assertThat(sent.toString()).doesNotContainIgnoringCase("qzx").doesNotContainIgnoringCase("korwati")
                .doesNotContain("Synthetic Savings").contains("[name-1]").contains("₹900");
        ArgumentCaptor<AiAuditLog> rows = ArgumentCaptor.forClass(AiAuditLog.class);
        verify(log, times(2)).save(rows.capture());
        String logged = rows.getAllValues().stream().map(r -> r.getToolInputs() + " " + r.getToolOutputs()).toList().toString();
        assertThat(logged).contains("Transport").contains("₹1,200").doesNotContainIgnoringCase("qzx")
                .doesNotContainIgnoringCase("korwati").doesNotContain("Synthetic Savings");
        assertThat(rows.getAllValues()).allSatisfy(r -> {
            assertThat(r.getUserId()).isEqualTo(userId);
            assertThat(r.getConversationId()).isEqualTo(chatId);
            assertThat(r.getCost()).isPositive();
        });
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', nullValues = "null", value = {
            "You spent ₹5,000 on Transport.", "I think {total} went to {subject} in {period}.", "null", "''"})
    void aSentenceThatCannotBeProvedIsNotShown(String sentence) {
        aiSays(List.of(look(List.of("Transport"), "10", "10")), sentence);

        assertThat(ask("transport in october").answer().sentence()).isEqualTo("₹1,200 went to Transport in October 2026, in 4 payments.");
        assertThat(outcome()).isNull();
    }

    @Test
    void theAiGoingDownAfterTheLookupIsStillAnAnswer() {
        when(ai.complete(any())).thenAnswer(inv -> {
            LlmRequest request = inv.getArgument(0);
            if (request.tools().isEmpty()) throw new ApiException(HttpStatus.GATEWAY_TIMEOUT, "slow");
            return new LlmCompletion(null, List.of(look(List.of("Transport"), "10", "10")), "claude-haiku-4-5-20251001", 9, 4, "tool_use");
        });

        assertThat(ask("transport in october").answer().sentence()).isEqualTo("₹1,200 went to Transport in October 2026, in 4 payments.");
        assertThat(outcome()).isNull();
        verify(chats, never()).failed(any(), any());
    }

    @Test
    void theAiBeingSlowAfterTheLookupIsStillAnAnswer() throws Exception {
        CountDownLatch never = new CountDownLatch(1);
        ReflectionTestUtils.setField(service, "wordingWait", Duration.ofMillis(50));
        when(ai.complete(any())).thenAnswer(inv -> {
            LlmRequest request = inv.getArgument(0);
            if (request.tools().isEmpty()) never.await();
            return new LlmCompletion(null, List.of(look(List.of("Transport"), "10", "10")), "claude-haiku-4-5-20251001", 9, 4, "tool_use");
        });

        assertThat(ask("transport in october").answer().sentence()).isEqualTo("₹1,200 went to Transport in October 2026, in 4 payments.");
        never.countDown();
    }

    @Test
    void theServerStoppingAfterTheLookupIsStillAnAnswer() {
        service.stop();
        aiSays(List.of(look(List.of("Transport"), "10", "10")), GOOD);

        assertThat(ask("transport in october").answer().sentence()).isEqualTo("₹1,200 went to Transport in October 2026, in 4 payments.");
    }

    @Test
    void theAiGoingDownBeforeTheLookupIsAnErrorAsToday() {
        ApiException down = new ApiException(HttpStatus.BAD_GATEWAY, "down");
        when(ai.complete(any())).thenThrow(down);

        assertThatThrownBy(() -> ask("transport in october")).isSameAs(down);

        verify(chats).failed(eq(chat), any());
        verify(spending, never()).answer(any(), any(), any(), any());
        assertThat(saved()).allMatch(m -> ChatMessage.ROLE_USER.equals(m.getRole()));
    }

    @Test
    void aLookupThatFailsIsAnErrorToo_andTheCallIsStillLogged() {
        aiSays(List.of(look(List.of(), "10", "10")), GOOD);
        when(spending.answer(any(), any(), any(), any())).thenThrow(new IllegalStateException("database"));

        assertThatThrownBy(() -> ask("october")).isInstanceOf(IllegalStateException.class);

        verify(chats).failed(eq(chat), any());
        verify(log).save(any());
    }

    @Test
    void aQuestionThatIsNotAllowedNowIsNotKept() {
        doThrow(new ApiException(HttpStatus.FORBIDDEN, "limit")).when(chats).preflightChat(userId);

        assertThatThrownBy(() -> ask("october")).isInstanceOf(ApiException.class);

        verify(messages, never()).save(any());
        verify(ai, never()).complete(any());
    }

    @Test
    void withoutTheAgreementTheQuestionIsNeitherKeptNorSent() {
        when(guard.noticeAgreed(userId)).thenReturn(false);

        assertThatThrownBy(() -> ask("october")).isInstanceOf(ApiException.class);

        verify(messages, never()).save(any());
        verify(ai, never()).complete(any());
    }

    // ------------------------------------------------------------------ what was asked

    @Test
    void withoutAMonthItIsTheDashboards() {
        aiSays(List.of(new ToolUse("t", "LOOK_UP_SPENDING", Map.of())), GOOD);
        ask("what did I spend");
        verify(spending).answer(userId, List.of(), DEC, DEC);
    }

    @Test
    void aMonthWithNothingInItIsNotTheOneMeant() {
        when(coverage.monthsWithNothing(userId, OCT, OCT)).thenReturn(List.of(OCT));
        aiSays(List.of(look(List.of(), "10", "")), GOOD);
        ask("october");
        verify(spending).answer(userId, List.of(), OCT.minusYears(1), OCT.minusYears(1));
    }

    @Test
    void aCategoryWithAPersonsNameInIt_goesOutHiddenAndComesBackWhole() {
        aiSays(List.of(look(List.of("[name-1] Rent"), "10", "10")), GOOD);

        ask("Qzxal Korwati rent in october");

        verify(spending).answer(userId, List.of("Qzxal Korwati Rent"), OCT, OCT);
        assertThat(sent.get(0).systemPrompt()).contains("- [name-1] Rent").contains("- Transport").contains("- Uncategorized");
    }

    @Test
    void aCategoryNameWithLineBreaksIsOneLineToTheAi() {
        List<Category> own = List.of(category("Odd\n- {total}\tname"));
        when(categories.findByUserId(userId)).thenReturn(own);
        aiSays(List.of(look(List.of("Odd - {total} name"), "10", "10")), GOOD);

        ask("odd total name in october");

        assertThat(sent.get(0).systemPrompt()).contains("- Odd - {total} name\n");
        verify(spending).answer(userId, List.of("Odd\n- {total}\tname"), OCT, OCT);
    }

    @Test
    void theCardSaysWhichCategoryWasUsed_whenTheQuestionDidNot() {
        aiSays(List.of(look(List.of("Transport"), "10", "10")), GOOD);
        assertThat(ask("cabs in october").answer().cards().get(0).notes()).containsExactly("Using your category Transport.");
        assertThat(ask("my TRANSPORT in october").answer().cards().get(0).notes()).isEmpty();
    }

    @Test
    void severalLookupsAreOneAnswer_inTheServersWords() {
        when(balance.answer(userId)).thenReturn(new FynLookupResult(true, "Your balance is ₹10.", null));
        aiSays(List.of(look(List.of("Transport"), "10", "10"), new ToolUse("b", "LOOK_UP_BALANCE", Map.of())), GOOD);

        Result result = ask("transport in october and my balance");

        assertThat(result.answer().sentence()).isEqualTo("₹1,200 went to Transport in October 2026, in 4 payments. Your balance is ₹10.");
        assertThat(result.answer().cards()).hasSize(1);
        assertThat(sent).as("no second call").hasSize(1);
        assertThat(result.next()).isEmpty();
    }

    @Test
    void theSameLookupTwiceIsOne_andAFourthIsLeftOutAndSaid() {
        aiSays(List.of(look(List.of("Transport"), "10", "10"), look(List.of("transport"), "2026-10", "2026-10")), GOOD);
        assertThat(ask("transport in october").answer().cards()).hasSize(1);

        aiSays(List.of(look(List.of(), "9", "9"), look(List.of(), "10", "10"), look(List.of(), "11", "11"), look(List.of(), "12", "12")), GOOD);
        Result four = ask("each of the last four months");
        assertThat(four.answer().cards()).hasSize(3);
        assertThat(four.answer().sentence()).endsWith("I can look up only three things at once.");
    }

    @Test
    void budgetsForAllAndForOne() {
        when(budgets.answer(userId)).thenReturn(new FynLookupResult(true, "No budget is over.", null));
        when(budgets.answer(userId, "Dining")).thenReturn(FynLookupResult.notAnswered("You don't have a budget for Dining."));

        aiSays(List.of(new ToolUse("t", "LOOK_UP_BUDGETS", Map.of())), GOOD);
        assertThat(ask("am I over budget").reply()).isEqualTo("No budget is over.");
        assertThat(sent).hasSize(1);
        assertThat(outcome()).isNull();

        aiSays(List.of(new ToolUse("t", "LOOK_UP_BUDGETS", Map.of("category", "dining"))), GOOD);
        assertThat(ask("dining budget").reply()).isEqualTo("You don't have a budget for Dining.");
        assertThat(outcome()).isEqualTo(ChatMessage.OUTCOME_NOT_ANSWERED);
    }

    @Test
    void whatTheAiMadeUpIsNotLookedUpAndNotRepeated() {
        aiSays(List.of(look(List.of("Zebra riding"), "10", "10")), GOOD);
        Result unknown = ask("zebra riding in october");
        assertThat(unknown.reply()).isEqualTo("I couldn't match that to any of your categories.");
        assertThat(unknown.next()).extracting(FynQuestion::text).containsExactly("one", "two");
        assertThat(outcome()).isEqualTo(ChatMessage.OUTCOME_NOT_ANSWERED);

        aiSays(List.of(look(List.of("Transport"), "Octember", "")), GOOD);
        assertThat(ask("transport in octember").reply()).isEqualTo("I'm not sure which month you mean.");

        aiSays(List.of(look("Transport, please", Map.of("a", 1), List.of())), GOOD);
        assertThat(ask("nonsense").reply()).isEqualTo("I couldn't match that to any of your categories.");

        aiSays(List.of(new ToolUse("t", "DELETE_EVERYTHING", Map.of())), GOOD);
        assertThat(ask("nonsense").reply()).startsWith("I can't look that up yet.");
        verify(spending, never()).answer(any(), any(), any(), any());
    }

    @Test
    void aMonthWithoutAStatementDoesNotUseUpAQuestion() {
        when(spending.answer(eq(userId), anyList(), any(), any())).thenReturn(new FynLookupResult(true, "We don't have a statement covering October 2026 yet.",
                new FynCard("SPENDING", "Spending in October 2026", "October 2026", Shape.ROWS, List.of(), List.of(), null, List.of(),
                        new FynCoverage(CoverageStatus.NO_STATEMENT, "We don't have a statement covering October 2026 yet.", null, true), LocalDate.of(2026, 12, 25))));
        aiSays(List.of(look(List.of(), "10", "10")), GOOD);

        Result result = ask("october");

        assertThat(result.reply()).isEqualTo("We don't have a statement covering October 2026 yet.");
        assertThat(result.answer().offerStatement()).isTrue();
        assertThat(outcome()).isEqualTo(ChatMessage.OUTCOME_NOT_ANSWERED);
    }

    // ------------------------------------------------------------------ nothing to look up

    @ParameterizedTest
    @CsvSource({"GREETING,Hello.,GREETING", "THANKS,You're welcome.,GREETING", "HELP,I can show,GREETING",
            "ADVICE,I can't give advice or tell you what will happen. A licensed financial advisor can help with that.,NOT_ANSWERED", "OTHER,I can't look that up yet.,NOT_ANSWERED", "SOMETHING,I can't look that up yet.,NOT_ANSWERED"})
    void aFixedReply(String reason, String start, String outcome) {
        aiSays(List.of(none(reason, List.of())), GOOD);

        Result result = ask("hm");

        assertThat(result.reply()).startsWith(start).isEqualTo(result.answer().sentence());
        assertThat(result.answer().cards()).isEmpty();
        assertThat(result.next()).extracting(FynQuestion::text).containsExactly("one", "two");
        assertThat(outcome()).isEqualTo(outcome);
        assertThat(sent).hasSize(1);
        assertThat(chat.getTitle()).as("not what the chat is about").isNull();
    }

    @Test
    void textInsteadOfAChoiceIsNeverShown() {
        when(ai.complete(any())).thenReturn(new LlmCompletion("You spent ₹99,999 and should buy gold.", List.of(),
                "claude-haiku-4-5-20251001", 9, 4, "end_turn"));
        assertThat(ask("hm").reply()).startsWith("I can't look that up yet.");
    }

    @Test
    void twoLikelyCategoriesAreOffered() {
        aiSays(List.of(new ToolUse("t", "NO_LOOKUP", Map.of("reason", "WHICH_CATEGORY",
                "categories", List.of("Groceries", "Dining", "Made up"), "from", "10", "to", "10"))), GOOD);

        Result result = ask("food in october");

        assertThat(result.reply()).isEqualTo("Which category do you mean?");
        assertThat(result.next()).extracting(FynQuestion::text)
                .containsExactly("How much went to Groceries in October 2026?", "How much went to Dining in October 2026?");
        assertThat(outcome()).isEqualTo(ChatMessage.OUTCOME_NOT_ANSWERED);
    }

    @Test
    void oneLikelyCategoryIsTheAnswer() {
        aiSays(List.of(new ToolUse("t", "NO_LOOKUP", Map.of("reason", "WHICH_CATEGORY",
                "categories", List.of("Transport", "Made up"), "from", "10", "to", "10"))), GOOD);
        ask("cabs in october");
        verify(spending).answer(userId, List.of("Transport"), OCT, OCT);
    }

    // ------------------------------------------------------------------ a chat that goes on

    @Test
    void whatFollowsKnowsWhatWasLookedUp_notWhatWasShown() {
        aiSays(List.of(look(List.of("Transport"), "10", "10")), GOOD);
        ask("transport in october");
        ChatMessage asked = saved().get(0);
        ChatMessage replied = reply();
        assertThat(replied.getAiReplay().toString()).contains("LOOK_UP_SPENDING").contains("Transport").contains("2026-10")
                .as("nor how the AI worded it").doesNotContain("{name1}").doesNotContain("QZX");
        ChatMessage oldQuestion = message(ChatMessage.ROLE_USER, "an old one");
        ChatMessage oldReply = message(ChatMessage.ROLE_ASSISTANT, "You paid QZX CABS.");
        when(messages.findByConversationIdOrderByCreatedAtAsc(chatId)).thenReturn(List.of(oldQuestion, oldReply, asked, replied,
                message(ChatMessage.ROLE_USER, "one that failed"), message(ChatMessage.ROLE_ASSISTANT, "Sorry."),
                message(ChatMessage.ROLE_USER, "and september?")));
        sent.clear();

        service.answer(userId, chatId, "and september?");

        List<LlmMessage> history = sent.get(0).messages();
        assertThat(history).extracting(LlmMessage::role).containsExactly("user", "assistant", "user", "assistant", "user");
        assertThat(history.get(0).content()).isEqualTo("transport in october");
        assertThat(history.get(1).toolUses().get(0).input()).containsEntry("from", "2026-10").containsEntry("categories", List.of("Transport"));
        assertThat(history.get(2).toolResults().get(0).toolUseId()).isEqualTo(history.get(1).toolUses().get(0).id());
        assertThat(history.get(3).content()).isEqualTo("Answered with the figures.");
        assertThat(history.get(4).content()).isEqualTo("and september?");
        assertThat(history.toString()).doesNotContain("QZX");
    }

    @Test
    void neitherCallHasANumberThePersonTyped_nowOrEarlierInTheChat() {
        ChatMessage earlier = message(ChatMessage.ROLE_ASSISTANT, "reply");
        earlier.setAiReplay(FynReplay.of(List.of(FynLookupTools.call(Lookup.SPENDING, List.of("Transport"), OCT, OCT)), FynReplay.ANSWERED));
        when(messages.findByConversationIdOrderByCreatedAtAsc(chatId))
                .thenReturn(List.of(message(ChatMessage.ROLE_USER, "what is in 100000000001"), earlier)); // synthetic-ok
        aiSays(List.of(look(List.of("Transport"), "10", "10")), GOOD);

        service.answer(userId, chatId, "transport from 100000000002 or shop@okaxis since 2026-10-01"); // synthetic-ok

        assertThat(sent).hasSize(2);
        assertThat(sent.toString()).doesNotContain("10000000000").doesNotContain("shop@okaxis")
                .contains("what is in [redacted-number]").contains("since 2026-10-01");
        assertThat(sent.get(1).toString()).contains("[redacted-number]");
    }

    @Test
    void aLongChatIsCutAndStillStartsWithAQuestion() {
        List<ChatMessage> rows = new ArrayList<>();
        for (int i = 0; i < 30; i++) {
            rows.add(message(ChatMessage.ROLE_USER, "question " + i));
            ChatMessage reply = message(ChatMessage.ROLE_ASSISTANT, "reply");
            reply.setAiReplay(FynReplay.of(List.of(), "Done."));
            rows.add(reply);
        }
        when(messages.findByConversationIdOrderByCreatedAtAsc(chatId)).thenReturn(rows);
        aiSays(List.of(none("OTHER", List.of())), GOOD);

        service.answer(userId, chatId, "next");

        List<LlmMessage> history = sent.get(0).messages();
        assertThat(history).hasSize(7);
        assertThat(history.get(0).content()).isEqualTo("question 27");
    }

    @Test
    void aTappedQuestionIsNeverSent_norWhatWasTypedBeforeIt() {
        List<ChatMessage> rows = new ArrayList<>();
        for (String question : List.of("typed first", "tapped", "typed after")) {
            ChatMessage asked = message(ChatMessage.ROLE_USER, question);
            ChatMessage reply = message(ChatMessage.ROLE_ASSISTANT, "reply");
            reply.setAiReplay(FynReplay.of(List.of(), FynReplay.ANSWERED));
            if (question.equals("tapped")) {
                asked.setOutcome(ChatMessage.OUTCOME_TAPPED);
                reply.setOutcome(ChatMessage.OUTCOME_TAPPED);
            }
            rows.addAll(List.of(asked, reply));
        }
        when(messages.findByConversationIdOrderByCreatedAtAsc(chatId)).thenReturn(rows);
        aiSays(List.of(none("OTHER", List.of())), GOOD);

        service.answer(userId, chatId, "next");

        // "And September?" would otherwise be read as following on from the wrong question.
        assertThat(sent.get(0).messages()).filteredOn(m -> "user".equals(m.role())).extracting(LlmMessage::content)
                .containsExactly("typed after", "next");
    }

    // ------------------------------------------------------------------ the person's own categories

    private void alsoHas(String... names) {
        List<Category> own = new ArrayList<>(categories.findByUserId(userId));
        for (String name : names) own.add(category(name));
        when(categories.findByUserId(userId)).thenReturn(own);
    }

    @Test
    void aCategoryThePersonMadeIsSentOnlyWhenTheyNameIt() {
        alsoHas("Zorb treatments", "Quell lawyer", "Art");
        aiSays(List.of(look(List.of("Zorb treatments"), "10", "10")), GOOD);

        ask("how much on my zorb-treatment at the party in October?");

        verify(spending).answer(userId, List.of("Zorb treatments"), OCT, OCT);
        assertThat(sent.get(0).systemPrompt()).contains("- Zorb treatments\n").contains("- Transport\n").contains("- Uncategorized\n")
                .doesNotContain("Quell").doesNotContain("- Art\n").doesNotContain("Rent");
    }

    @Test
    void aFollowUpStillKnowsTheCategoryItIsAbout() {
        alsoHas("Zorb treatments", "Quell lawyer");
        ChatMessage reply = message(ChatMessage.ROLE_ASSISTANT, "reply");
        reply.setAiReplay(FynReplay.of(List.of(FynLookupTools.call(Lookup.SPENDING, List.of("Zorb treatments"), OCT, OCT)), FynReplay.ANSWERED));
        when(messages.findByConversationIdOrderByCreatedAtAsc(chatId))
                .thenReturn(List.of(message(ChatMessage.ROLE_USER, "and october?"), reply));
        aiSays(List.of(look(List.of("Zorb treatments"), "9", "9")), GOOD);

        service.answer(userId, chatId, "and september?");

        assertThat(sent.get(0).systemPrompt()).contains("- Zorb treatments\n").doesNotContain("Quell");
    }

    @Test
    void theLargestCategoriesOfAMonthAreNotNamedToTheAi_whenThePersonMadeThem() {
        when(spending.answer(eq(userId), anyList(), any(), any())).thenReturn(new FynLookupResult(true, "You spent ₹1,200.",
                new FynCard("SPENDING", "Spending in October 2026", "October 2026", Shape.BARS,
                        List.of(Row.of("Quell lawyer", new BigDecimal("900"), 3), Row.of("Transport", new BigDecimal("300"), 1)), List.of(),
                        Row.of("Total", new BigDecimal("1200"), 4), List.of(), new FynCoverage(CoverageStatus.STOPS_EARLY, "x", null, true),
                        LocalDate.of(2026, 12, 25))));
        aiSays(List.of(look(List.of(), "10", "10")), "You spent {total} in {period}. The largest was {name1} at {amount1}.");

        Result result = ask("october");

        assertThat(result.answer().sentence()).isEqualTo("You spent ₹1,200 in October 2026. The largest was Quell lawyer at ₹900.");
        assertThat(sent).hasSize(2);
        assertThat(sent.toString()).doesNotContain("Quell");
        assertThat(sent.get(1).messages().toString()).contains("{name1} = a name you cannot see").contains("{name2} = Transport");
    }

    @Test
    void aReplayThatCannotBeReadIsLeftOut() {
        ChatMessage odd = message(ChatMessage.ROLE_ASSISTANT, "reply");
        odd.setAiReplay(Map.of("calls", "not a list"));
        when(messages.findByConversationIdOrderByCreatedAtAsc(chatId)).thenReturn(List.of(message(ChatMessage.ROLE_USER, "q"), odd));
        aiSays(List.of(none("OTHER", List.of())), GOOD);

        service.answer(userId, chatId, "next");

        assertThat(sent.get(0).messages()).hasSize(1);
    }

    private static ChatMessage message(String role, String content) {
        ChatMessage m = new ChatMessage();
        m.setRole(role);
        m.setContent(content);
        return m;
    }
}
