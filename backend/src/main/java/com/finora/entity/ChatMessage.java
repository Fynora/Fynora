package com.finora.entity;

import jakarta.persistence.*;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

/**
 * One turn in a {@link ChatConversation} (Phase 4). See docs/superpowers/specs/
 * 2026-09-13-fino-ai-implementation-plan.md §4.6 for feedback -- nullable, only ever set on an
 * ASSISTANT-role row by a user's thumbs up/down tap; not constrained in SQL (see V202's comment),
 * enforced at the service layer instead.
 */
@Entity
@Table(name = "chat_messages")
public class ChatMessage {

    public static final String ROLE_USER = "USER";
    public static final String ROLE_ASSISTANT = "ASSISTANT";
    public static final String ROLE_SYSTEM = "SYSTEM";
    public static final String ROLE_TOOL = "TOOL";

    public static final String FEEDBACK_HELPFUL = "HELPFUL";
    public static final String FEEDBACK_NOT_HELPFUL = "NOT_HELPFUL";

    /** Why a question does not count towards the daily limit; null when it counts. */
    public static final String OUTCOME_FAILED = "FAILED";
    public static final String OUTCOME_NOT_ANSWERED = "NOT_ANSWERED";
    /** "Thank you", "hello": neither a question used up nor one that went unanswered. */
    public static final String OUTCOME_GREETING = "GREETING";
    /** A tapped question, answered without AI. On both rows of the turn: the answer names shops from the
     *  person's records, so neither row is ever sent to the AI. */
    public static final String OUTCOME_TAPPED = "TAPPED";

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "conversation_id", nullable = false)
    private UUID conversationId;

    @Column(nullable = false, length = 20)
    private String role;

    @Column(nullable = false, columnDefinition = "text")
    private String content;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "tool_calls_json", columnDefinition = "jsonb")
    private Map<String, Object> toolCallsJson;

    @Column(length = 20)
    private String feedback;

    /** One of the {@code OUTCOME_} values, or null while the question counts. USER rows only, but for
     *  {@link #OUTCOME_TAPPED}. */
    @Column(length = 20)
    private String outcome;

    /** The figures under a tapped or typed answer, as JSON text: mapped as a Map, the amounts would come back as doubles. */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "answer_json", columnDefinition = "jsonb")
    private String answerJson;

    /** What a later question tells the AI about this answer, in place of {@link #content}, which can name shops
     *  and accounts: {@code {"calls": [{"name", "input"}], "said": "..."}}. Written with an answer that came from a
     *  lookup; a row that has it is never sent by the older chat. */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "ai_replay", columnDefinition = "jsonb")
    private Map<String, Object> aiReplay;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    public UUID getId() { return id; }
    public UUID getConversationId() { return conversationId; }
    public void setConversationId(UUID conversationId) { this.conversationId = conversationId; }
    public String getRole() { return role; }
    public void setRole(String role) { this.role = role; }
    public String getContent() { return content; }
    public void setContent(String content) { this.content = content; }
    public Map<String, Object> getToolCallsJson() { return toolCallsJson; }
    public void setToolCallsJson(Map<String, Object> toolCallsJson) { this.toolCallsJson = toolCallsJson; }
    public String getFeedback() { return feedback; }
    public void setFeedback(String feedback) { this.feedback = feedback; }
    public String getOutcome() { return outcome; }
    public void setOutcome(String outcome) { this.outcome = outcome; }
    public String getAnswerJson() { return answerJson; }
    public void setAnswerJson(String answerJson) { this.answerJson = answerJson; }
    public Map<String, Object> getAiReplay() { return aiReplay; }
    public void setAiReplay(Map<String, Object> aiReplay) { this.aiReplay = aiReplay; }
    public Instant getCreatedAt() { return createdAt; }
}
