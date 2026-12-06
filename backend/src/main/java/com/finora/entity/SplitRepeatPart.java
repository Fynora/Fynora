package com.finora.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.math.BigDecimal;
import java.util.UUID;

/** One person's part of a {@link SplitRepeat} (V356), copied from the split it was set on. */
@Entity
@Table(name = "split_repeat_parts")
public class SplitRepeatPart {

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "repeat_id", nullable = false)
    private UUID repeatId;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "person_key", nullable = false)
    private String personKey;

    @Column(name = "position", nullable = false)
    private int position;

    @Column(name = "amount", nullable = false, precision = 15, scale = 2)
    private BigDecimal amount;

    @Column(name = "parts")
    private Integer parts;

    /** Part 13 (V361): this person's due date as days after the bill; null with none. */
    @Column(name = "due_days")
    private Integer dueDays;

    protected SplitRepeatPart() {}

    public SplitRepeatPart(UUID repeatId, UUID userId, String personKey, int position, BigDecimal amount, Integer parts) {
        this.repeatId = repeatId;
        this.userId = userId;
        this.personKey = personKey;
        this.position = position;
        this.amount = amount;
        this.parts = parts;
    }

    public UUID getId() { return id; }
    public UUID getRepeatId() { return repeatId; }
    public UUID getUserId() { return userId; }
    public String getPersonKey() { return personKey; }
    public int getPosition() { return position; }
    public BigDecimal getAmount() { return amount; }
    public Integer getParts() { return parts; }
    public Integer getDueDays() { return dueDays; }
    public void setDueDays(Integer dueDays) { this.dueDays = dueDays; }
}
