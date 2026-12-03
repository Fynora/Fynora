package com.finora.entity;

import com.finora.util.CounterpartyType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;
import java.util.UUID;

/** "{@code payeeKey} is the same payee as {@code mainKey}", said by one customer (V346). See
 *  {@link com.finora.util.PayeeJoins} for how readers use it. */
@Entity
@Table(name = "payee_joins")
public class PayeeJoin {

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "payee_key", nullable = false)
    private String payeeKey;

    @Column(name = "main_key", nullable = false)
    private String mainKey;

    /** The "who is this?" answer given while joining; null when none was asked or "Not sure". */
    @Enumerated(EnumType.STRING)
    @Column(name = "who_type")
    private CounterpartyType whoType;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt = Instant.now();

    protected PayeeJoin() {}

    public PayeeJoin(UUID userId, String payeeKey, String mainKey, CounterpartyType whoType) {
        this.userId = userId;
        this.payeeKey = payeeKey;
        this.mainKey = mainKey;
        this.whoType = whoType;
    }

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public String getPayeeKey() { return payeeKey; }
    public String getMainKey() { return mainKey; }
    public CounterpartyType getWhoType() { return whoType; }
    public void setWhoType(CounterpartyType whoType) { this.whoType = whoType; this.updatedAt = Instant.now(); }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
}
