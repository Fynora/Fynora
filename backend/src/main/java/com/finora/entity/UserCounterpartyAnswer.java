package com.finora.entity;

import com.finora.util.CounterpartyType;
import jakarta.persistence.*;

import java.time.Instant;
import java.util.UUID;

/**
 * A customer's answer to "who is this?" for one payee key (V341). Rows carrying the key are stamped
 * with the answer and flagged {@code counterparty_type_set_by_customer}; this row is what lets rows
 * imported later arrive already answered. Only keys that identify one payee are saved.
 */
@Entity
@Table(name = "user_counterparty_answers")
public class UserCounterpartyAnswer {

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "counterparty_key", nullable = false)
    private String counterpartyKey;

    @Enumerated(EnumType.STRING)
    @Column(name = "counterparty_type", nullable = false)
    private CounterpartyType counterpartyType;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt = Instant.now();

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public void setUserId(UUID userId) { this.userId = userId; }
    public String getCounterpartyKey() { return counterpartyKey; }
    public void setCounterpartyKey(String counterpartyKey) { this.counterpartyKey = counterpartyKey; }
    public CounterpartyType getCounterpartyType() { return counterpartyType; }
    public void setCounterpartyType(CounterpartyType counterpartyType) { this.counterpartyType = counterpartyType; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
}
