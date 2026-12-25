package com.finora.service;

import com.finora.entity.AiAuditLog;
import com.finora.exception.ApiException;
import com.finora.integrations.anthropic.LlmClient;
import com.finora.integrations.anthropic.LlmClient.LlmCompletion;
import com.finora.integrations.anthropic.LlmClient.LlmRequest;
import com.finora.integrations.anthropic.LlmClient.ToolUse;
import com.finora.repository.AiAuditLogRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;

import java.math.BigDecimal;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

/** Calls the AI for Ask Fyn and writes the one {@code ai_audit_log} row every call has, answered or not. */
final class FynAiCalls {

    private static final Logger log = LoggerFactory.getLogger(FynAiCalls.class);

    private final LlmClient llmClient;
    private final AiAuditLogRepository auditLog;
    private final String promptVersion;

    FynAiCalls(LlmClient llmClient, AiAuditLogRepository auditLog, String promptVersion) {
        this.llmClient = llmClient;
        this.auditLog = auditLog;
        this.promptVersion = promptVersion;
    }

    /** {@code latencyMs} is the AI's own, without the lookups that follow it. */
    record Call(LlmCompletion completion, int latencyMs) {}

    /** A call that fails is logged here. One that answers is for the caller to log, once it knows what its
     *  lookups returned: that belongs on the same row. */
    Call call(UUID userId, UUID conversationId, LlmRequest request) {
        long startedAt = System.currentTimeMillis();
        try {
            return new Call(llmClient.complete(request), (int) (System.currentTimeMillis() - startedAt));
        } catch (RuntimeException e) {
            write(userId, conversationId, null, (int) (System.currentTimeMillis() - startedAt), e.getMessage(), null, null);
            if (e instanceof ApiException apiException) throw apiException;
            throw new ApiException(HttpStatus.BAD_GATEWAY, "Fyn could not answer that right now.");
        }
    }

    /** @param toolInputs  keyed by the id of the call the AI made, never by its name: it can make the same one
     *                     twice in a round. Null, like {@code toolOutputs}, for an answer that made none */
    void log(UUID userId, UUID conversationId, Call call, Map<String, Object> toolInputs, Map<String, Object> toolOutputs) {
        write(userId, conversationId, call.completion(), call.latencyMs(), null, toolInputs, toolOutputs);
    }

    private void write(UUID userId, UUID conversationId, LlmCompletion completion, int latencyMs, String error,
                       Map<String, Object> toolInputs, Map<String, Object> toolOutputs) {
        AiAuditLog row = new AiAuditLog();
        row.setUserId(userId);
        row.setConversationId(conversationId);
        row.setModel(completion != null ? completion.model() : "unknown");
        row.setPromptVersion(promptVersion);
        if (completion != null && completion.requestsToolUse()) {
            row.setToolName(completion.toolUses().stream().map(ToolUse::name).collect(Collectors.joining(",")));
        }
        row.setToolInputs(toolInputs);
        row.setToolOutputs(toolOutputs);
        row.setTokensIn(completion != null ? completion.tokensIn() : 0);
        row.setTokensOut(completion != null ? completion.tokensOut() : 0);

        BigDecimal cost = BigDecimal.ZERO;
        String costError = error;
        if (completion != null) {
            try {
                cost = FynPricing.cost(completion.model(), completion.tokensIn(), completion.cacheCreationInputTokens(),
                        completion.cacheReadInputTokens(), completion.tokensOut());
            } catch (IllegalArgumentException e) {
                log.error("Fyn chat call succeeded but has no known price for model {} -- add it to FynPricing.RATES",
                        completion.model());
                costError = "Cost unknown: " + e.getMessage();
            }
        }
        row.setCost(cost);
        row.setLatencyMs(latencyMs);
        row.setError(costError);
        auditLog.save(row);
    }
}
