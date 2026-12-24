package com.finora.service;

import com.finora.dto.InsightAcknowledgementDto;
import com.finora.dto.InsightSavedRowDto;
import com.finora.repository.InsightAcknowledgementRepository;
import com.finora.repository.InsightSavedRowRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/** The Insights rows a user marked "Got it" (V277), which are hidden, or "Check later" (V388), which move to the end. */
@Service
public class InsightAcknowledgementService {

    private final InsightAcknowledgementRepository repository;
    private final InsightSavedRowRepository savedRows;

    public InsightAcknowledgementService(InsightAcknowledgementRepository repository, InsightSavedRowRepository savedRows) {
        this.repository = repository;
        this.savedRows = savedRows;
    }

    @Transactional(readOnly = true)
    public List<InsightAcknowledgementDto> list(UUID userId) {
        return repository.findByUserId(userId).stream()
                .map(a -> new InsightAcknowledgementDto(a.getKind(), a.getItemKey()))
                .toList();
    }

    @Transactional
    public void acknowledge(UUID userId, InsightAcknowledgementDto request) {
        repository.insertIfAbsent(userId, request.kind(), request.itemKey());
    }

    @Transactional
    public void undo(UUID userId, InsightAcknowledgementDto request) {
        repository.deleteOne(userId, request.kind(), request.itemKey());
    }

    @Transactional
    public void save(UUID userId, InsightSavedRowDto request) {
        savedRows.insertIfAbsent(userId, request.kind(), request.itemKey());
    }

    @Transactional
    public void unsave(UUID userId, InsightSavedRowDto request) {
        savedRows.deleteOne(userId, request.kind(), request.itemKey());
    }

    /** The rows kept for later, each as {@code KIND|itemKey}: the row's own key on the list. */
    @Transactional(readOnly = true)
    public Set<String> savedKeys(UUID userId) {
        return savedRows.findByUserIdOrderBySavedAtAsc(userId).stream()
                .map(r -> r.getKind() + "|" + r.getItemKey()).collect(Collectors.toSet());
    }
}
