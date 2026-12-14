package com.finora.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.math.BigDecimal;
import java.util.UUID;

/** One person's part of an {@link EventOtherBill} (V377). {@code personKey} null: the user's own part. */
@Entity
@Table(name = "event_other_bill_parts")
public class EventOtherBillPart {

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "other_bill_id", nullable = false)
    private UUID otherBillId;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "person_key")
    private String personKey;

    @Column(name = "position", nullable = false)
    private int position;

    @Column(name = "amount", nullable = false, precision = 15, scale = 2)
    private BigDecimal amount;

    @Column(name = "parts")
    private Integer parts;

    protected EventOtherBillPart() {}

    public EventOtherBillPart(UUID otherBillId, UUID userId, String personKey, int position, BigDecimal amount, Integer parts) {
        this.otherBillId = otherBillId;
        this.userId = userId;
        this.personKey = personKey;
        this.position = position;
        this.amount = amount;
        this.parts = parts;
    }

    public UUID getId() { return id; }
    public UUID getOtherBillId() { return otherBillId; }
    public UUID getUserId() { return userId; }
    public String getPersonKey() { return personKey; }
    public int getPosition() { return position; }
    public BigDecimal getAmount() { return amount; }
    public Integer getParts() { return parts; }
    /** The user's own part. */
    public boolean isUsers() { return personKey == null; }
}
