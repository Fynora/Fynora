package com.finora.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.finora.dto.FynAskDtos.FynAnswer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** A tapped Fyn answer to the text kept in {@code chat_messages.answer_json}, and back. */
final class FynAnswerJson {

    private static final Logger log = LoggerFactory.getLogger(FynAnswerJson.class);

    /** Its own, so that a change to how the API writes JSON cannot make old answers unreadable. */
    private static final ObjectMapper MAPPER = new ObjectMapper()
            .registerModule(new JavaTimeModule())
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
            .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);

    private FynAnswerJson() {}

    static String write(FynAnswer answer) {
        try {
            return MAPPER.writeValueAsString(answer);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Could not write a Fyn answer", e);
        }
    }

    /** Null when there is none, or when it was written by a version this one cannot read: the message still
     *  has its words, and one old card must not stop a whole chat from opening. */
    static FynAnswer read(String json) {
        if (json == null) return null;
        try {
            FynAnswer answer = MAPPER.readValue(json, FynAnswer.class);
            return answer == null || answer.sentence() == null ? null : answer;
        } catch (JsonProcessingException e) {
            // The class only: Jackson's message can quote the answer.
            log.warn("Fyn: a kept answer could not be read: {}", e.getClass().getSimpleName());
            return null;
        }
    }
}
