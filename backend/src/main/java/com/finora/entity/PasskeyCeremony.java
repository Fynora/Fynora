package com.finora.entity;

import jakarta.persistence.*;

import java.time.Instant;
import java.util.UUID;

/**
 * A passkey ceremony in progress (V383__admin_passkeys.sql): the request the server sent the
 * browser, kept until the browser answers. Single use ({@code usedAt}), and short-lived.
 */
@Entity
@Table(name = "passkey_ceremonies")
public class PasskeyCeremony {

    public static final String KIND_REGISTER = "REGISTER";
    public static final String KIND_SIGN_IN = "SIGN_IN";

    @Id
    @GeneratedValue
    private UUID id;

    @Column(nullable = false, length = 16)
    private String kind;

    /** The account adding a passkey; null for a sign-in. */
    @Column(name = "user_id")
    private UUID userId;

    @Column(name = "request_json", nullable = false, columnDefinition = "TEXT")
    private String requestJson;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @Column(name = "expires_at", nullable = false)
    private Instant expiresAt;

    @Column(name = "used_at")
    private Instant usedAt;

    public UUID getId() { return id; }
    public String getKind() { return kind; }
    public void setKind(String kind) { this.kind = kind; }
    public UUID getUserId() { return userId; }
    public void setUserId(UUID userId) { this.userId = userId; }
    public String getRequestJson() { return requestJson; }
    public void setRequestJson(String requestJson) { this.requestJson = requestJson; }
    public Instant getExpiresAt() { return expiresAt; }
    public void setExpiresAt(Instant expiresAt) { this.expiresAt = expiresAt; }
    public Instant getUsedAt() { return usedAt; }
    public void setUsedAt(Instant usedAt) { this.usedAt = usedAt; }
}
