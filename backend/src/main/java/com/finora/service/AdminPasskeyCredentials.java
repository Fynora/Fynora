package com.finora.service;

import com.finora.entity.AdminPasskey;
import com.finora.entity.User;
import com.finora.repository.AdminPasskeyRepository;
import com.finora.repository.UserRepository;
import com.yubico.webauthn.CredentialRepository;
import com.yubico.webauthn.RegisteredCredential;
import com.yubico.webauthn.data.ByteArray;
import com.yubico.webauthn.data.PublicKeyCredentialDescriptor;
import org.springframework.stereotype.Component;

import java.nio.ByteBuffer;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * Admin passkeys (V383). What the WebAuthn library asks of the database, answered from
 * {@code admin_passkeys}. The library's "username" is the admin's email, which is also what the
 * browser shows when it asks which passkey to use. The "user handle" is the account id's 16
 * bytes, and it is what a sign-in is matched on: it stays the same when the email changes.
 *
 * <p>Only admin-scope accounts are answered for. A customer account has no passkeys, and the
 * library is never told about one.
 */
@Component
public class AdminPasskeyCredentials implements CredentialRepository {

    private final AdminPasskeyRepository passkeyRepository;
    private final UserRepository userRepository;

    public AdminPasskeyCredentials(AdminPasskeyRepository passkeyRepository, UserRepository userRepository) {
        this.passkeyRepository = passkeyRepository;
        this.userRepository = userRepository;
    }

    static ByteArray userHandleOf(UUID userId) {
        ByteBuffer buffer = ByteBuffer.allocate(16);
        buffer.putLong(userId.getMostSignificantBits());
        buffer.putLong(userId.getLeastSignificantBits());
        return new ByteArray(buffer.array());
    }

    /** The account id a user handle carries, or empty when it is not 16 bytes. */
    static Optional<UUID> userIdOf(ByteArray userHandle) {
        if (userHandle == null || userHandle.size() != 16) return Optional.empty();
        ByteBuffer buffer = ByteBuffer.wrap(userHandle.getBytes());
        return Optional.of(new UUID(buffer.getLong(), buffer.getLong()));
    }

    private Optional<User> adminAccountByEmail(String email) {
        if (email == null || email.isBlank()) return Optional.empty();
        return userRepository.findByEmailIgnoreCaseAndAccountScope(email.trim(), User.SCOPE_ADMIN);
    }

    private Optional<User> adminAccount(UUID userId) {
        return userRepository.findById(userId)
                .filter(u -> User.SCOPE_ADMIN.equalsIgnoreCase(u.getAccountScope()));
    }

    @Override
    public Set<PublicKeyCredentialDescriptor> getCredentialIdsForUsername(String username) {
        return adminAccountByEmail(username)
                .map(u -> passkeyRepository.findByUserIdOrderByCreatedAtAsc(u.getId()).stream()
                        .map(p -> PublicKeyCredentialDescriptor.builder()
                                .id(new ByteArray(p.getCredentialId())).build())
                        .collect(Collectors.toSet()))
                .orElse(Set.of());
    }

    @Override
    public Optional<ByteArray> getUserHandleForUsername(String username) {
        return adminAccountByEmail(username).map(u -> userHandleOf(u.getId()));
    }

    @Override
    public Optional<String> getUsernameForUserHandle(ByteArray userHandle) {
        return userIdOf(userHandle).flatMap(this::adminAccount).map(User::getEmail);
    }

    @Override
    public Optional<RegisteredCredential> lookup(ByteArray credentialId, ByteArray userHandle) {
        return passkeyRepository.findByCredentialId(credentialId.getBytes())
                .filter(p -> java.util.Arrays.equals(p.getUserHandle(), userHandle.getBytes()))
                .map(AdminPasskeyCredentials::toRegistered);
    }

    @Override
    public Set<RegisteredCredential> lookupAll(ByteArray credentialId) {
        return passkeyRepository.findByCredentialId(credentialId.getBytes())
                .map(p -> Set.of(toRegistered(p)))
                .orElse(Set.of());
    }

    private static RegisteredCredential toRegistered(AdminPasskey p) {
        return RegisteredCredential.builder()
                .credentialId(new ByteArray(p.getCredentialId()))
                .userHandle(new ByteArray(p.getUserHandle()))
                .publicKeyCose(new ByteArray(p.getPublicKeyCose()))
                .signatureCount(p.getSignatureCount())
                .backupEligible(p.isBackupEligible())
                .backupState(p.isBackedUp())
                .build();
    }
}
