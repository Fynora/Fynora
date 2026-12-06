package com.finora.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

/** One person's part of a {@link BillSplit} (V353). {@code letGoAt}: the user let the unpaid rest go. */
@Entity
@Table(name = "split_parts")
public class SplitPart {

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "split_id", nullable = false)
    private UUID splitId;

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

    @Column(name = "let_go_at")
    private Instant letGoAt;

    /** When let go: what the person's page (cash, let go) had closed of it then, which still lowers the bill (V354). */
    @Column(name = "let_go_page_closed", precision = 15, scale = 2)
    private BigDecimal letGoPageClosed;

    /** Part 13 (V361): when this person said they would pay their part; null with none. */
    @Column(name = "due_date")
    private java.time.LocalDate dueDate;

    protected SplitPart() {}

    public SplitPart(UUID splitId, UUID userId, String personKey, int position, BigDecimal amount, Integer parts) {
        this.splitId = splitId;
        this.userId = userId;
        this.personKey = personKey;
        this.position = position;
        this.amount = amount;
        this.parts = parts;
    }

    public UUID getId() { return id; }
    public UUID getSplitId() { return splitId; }
    public UUID getUserId() { return userId; }
    public String getPersonKey() { return personKey; }
    public int getPosition() { return position; }
    public void setPosition(int position) { this.position = position; }
    public BigDecimal getAmount() { return amount; }
    public void setAmount(BigDecimal amount) { this.amount = amount; }
    public Integer getParts() { return parts; }
    public void setParts(Integer parts) { this.parts = parts; }
    public Instant getLetGoAt() { return letGoAt; }
    public void setLetGoAt(Instant letGoAt) { this.letGoAt = letGoAt; }
    public BigDecimal getLetGoPageClosed() { return letGoPageClosed; }
    public void setLetGoPageClosed(BigDecimal letGoPageClosed) { this.letGoPageClosed = letGoPageClosed; }
    public java.time.LocalDate getDueDate() { return dueDate; }
    public void setDueDate(java.time.LocalDate dueDate) { this.dueDate = dueDate; }
}
