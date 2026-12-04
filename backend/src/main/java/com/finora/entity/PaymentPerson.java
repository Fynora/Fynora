package com.finora.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;
import java.util.UUID;

/** "This payment was {@code personKey}'s", said by one customer about a payment whose bank line names
 *  no one payee (V351, people spec Part 5). Read through {@link com.finora.people.PersonKeys}. */
@Entity
@Table(name = "payment_people")
public class PaymentPerson {

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "txn_id", nullable = false)
    private UUID txnId;

    @Column(name = "person_key", nullable = false)
    private String personKey;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    protected PaymentPerson() {}

    public PaymentPerson(UUID userId, UUID txnId, String personKey) {
        this.userId = userId;
        this.txnId = txnId;
        this.personKey = personKey;
    }

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public UUID getTxnId() { return txnId; }
    public String getPersonKey() { return personKey; }
    public void setPersonKey(String personKey) { this.personKey = personKey; }
    public Instant getCreatedAt() { return createdAt; }
}
