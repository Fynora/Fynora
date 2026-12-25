package com.finora.service;

import com.finora.dto.FynAskDtos.FynChat;
import com.finora.dto.FynAskDtos.FynChatItem;
import com.finora.dto.FynAskDtos.FynChatList;
import com.finora.dto.FynAskDtos.FynTurn;
import com.finora.entity.ChatConversation;
import com.finora.entity.ChatMessage;
import com.finora.exception.ApiException;
import com.finora.repository.ChatConversationRepository;
import com.finora.repository.ChatMessageRepository;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Slice;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

/** A person's own past chats with Fyn, typed and tapped, as they were. */
@Service
public class FynChatsService {

    private static final int PAGE_SIZE = 20;
    /** Far past anyone's last chat, and small enough for the database's row offset. */
    private static final int LAST_PAGE = 100_000;

    private final ChatConversationRepository conversations;
    private final ChatMessageRepository messages;

    FynChatsService(ChatConversationRepository conversations, ChatMessageRepository messages) {
        this.conversations = conversations;
        this.messages = messages;
    }

    @Transactional(readOnly = true)
    public FynChatList list(UUID userId, int page) {
        if (page < 0) throw new ApiException(HttpStatus.BAD_REQUEST, "page must be 0 or more");
        Slice<ChatConversation> chats = conversations.findByUserIdOrderByUpdatedAtDescIdDesc(userId,
                PageRequest.of(Math.min(page, LAST_PAGE), PAGE_SIZE));
        return new FynChatList(chats.stream().map(c -> new FynChatItem(c.getId(), titleOf(c), c.getUpdatedAt())).toList(),
                chats.hasNext());
    }

    @Transactional(readOnly = true)
    public FynChat one(UUID userId, UUID id) {
        ChatConversation chat = conversations.findByIdAndUserId(id, userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "No such conversation."));
        return new FynChat(chat.getId(), titleOf(chat), messages.findByConversationIdOrderByCreatedAtAsc(id).stream()
                .map(m -> new FynTurn(m.getId(), ChatMessage.ROLE_USER.equals(m.getRole()) ? "user" : "assistant",
                        m.getContent(), m.getFeedback(), FynAnswerJson.read(m.getAnswerJson()), m.getCreatedAt()))
                .toList());
    }

    /** A chat whose first question never got an answer has no title. */
    private static String titleOf(ChatConversation chat) {
        return chat.getTitle() == null || chat.getTitle().isBlank() ? "Chat" : chat.getTitle();
    }
}
