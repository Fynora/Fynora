package com.finora.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.config.EmailProperties;
import com.finora.dto.AdminPasskeyDtos.CeremonyResponse;
import com.finora.dto.AdminPasskeyDtos.PasskeyDto;
import com.finora.entity.AdminPasskey;
import com.finora.entity.PasskeyCeremony;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.repository.AdminPasskeyRepository;
import com.finora.repository.PasskeyCeremonyRepository;
import com.finora.repository.UserRepository;
import com.finora.config.RequestMetadata;
import com.finora.util.AfterCommit;
import com.yubico.webauthn.AssertionRequest;
import com.yubico.webauthn.AssertionResult;
import com.yubico.webauthn.FinishAssertionOptions;
import com.yubico.webauthn.FinishRegistrationOptions;
import com.yubico.webauthn.RegistrationResult;
import com.yubico.webauthn.RelyingParty;
import com.yubico.webauthn.StartAssertionOptions;
import com.yubico.webauthn.StartRegistrationOptions;
import com.yubico.webauthn.data.AuthenticatorSelectionCriteria;
import com.yubico.webauthn.data.PublicKeyCredential;
import com.yubico.webauthn.data.PublicKeyCredentialCreationOptions;
import com.yubico.webauthn.data.RelyingPartyIdentity;
import com.yubico.webauthn.data.ResidentKeyRequirement;
import com.yubico.webauthn.data.UserIdentity;
import com.yubico.webauthn.data.UserVerificationRequirement;
import com.yubico.webauthn.exception.AssertionFailedException;
import com.yubico.webauthn.exception.RegistrationFailedException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.IOException;
import java.net.URI;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executor;

/**
 * Admin passkeys (V383, Sid 2026-12-21). An admin can sign in to the admin portal with a passkey
 * instead of the password and authenticator code. Those stay as the way back in if a device is
 * lost, so a passkey is an extra way in, never the only one.
 *
 * <p>A passkey counts as both sign-in steps: the private key never leaves the device (something
 * the admin has), and every use is unlocked on the device with a fingerprint, face or device PIN
 * (something they are or know). User verification is required at both creation and sign-in, and
 * checked again here after the library has checked it.
 *
 * <p>The relying party is the admin portal's own host ({@code app.email.admin-app-base-url}), so a
 * passkey made for the admin portal never works on the customer website, and the browser offers
 * it only on the admin portal's own origin.
 */
@Service
public class AdminPasskeyService {

    private static final Logger log = LoggerFactory.getLogger(AdminPasskeyService.class);

    static final Duration CEREMONY_TTL = Duration.ofMinutes(5);
    static final int MAX_PASSKEYS_PER_ACCOUNT = 10;
    private static final long BROWSER_TIMEOUT_MS = CEREMONY_TTL.toMillis();

    private final AdminPasskeyRepository passkeyRepository;
    private final PasskeyCeremonyRepository ceremonyRepository;
    private final UserRepository userRepository;
    private final AdminMfaService adminMfaService;
    private final AuditService auditService;
    private final EmailProvider emailProvider;
    private final RequestMetadata requestMetadata;
    private final Executor authEmailExecutor;
    private final ObjectMapper objectMapper;
    /** Empty when the admin portal's address is missing or not a usable origin: passkeys are then
     *  turned away with a 503 rather than made for the wrong site. */
    private final Optional<RelyingParty> relyingParty;

    public AdminPasskeyService(AdminPasskeyRepository passkeyRepository,
                               PasskeyCeremonyRepository ceremonyRepository,
                               UserRepository userRepository,
                               AdminPasskeyCredentials credentials,
                               AdminMfaService adminMfaService,
                               AuditService auditService,
                               EmailProvider emailProvider,
                               RequestMetadata requestMetadata,
                               @Qualifier("authEmailExecutor") Executor authEmailExecutor,
                               ObjectMapper objectMapper,
                               EmailProperties emailProperties) {
        this.passkeyRepository = passkeyRepository;
        this.ceremonyRepository = ceremonyRepository;
        this.userRepository = userRepository;
        this.adminMfaService = adminMfaService;
        this.auditService = auditService;
        this.emailProvider = emailProvider;
        this.requestMetadata = requestMetadata;
        this.authEmailExecutor = authEmailExecutor;
        this.objectMapper = objectMapper;
        this.relyingParty = relyingPartyFor(emailProperties.getAdminAppBaseUrl(), credentials);
    }

    /**
     * The relying party for the admin portal at {@code adminAppBaseUrl}: its host is the relying
     * party id, and its origin (scheme, host and any port) is the only origin accepted.
     */
    static Optional<RelyingParty> relyingPartyFor(String adminAppBaseUrl, AdminPasskeyCredentials credentials) {
        if (adminAppBaseUrl == null || adminAppBaseUrl.isBlank()) {
            log.warn("Admin passkeys are off: app.email.admin-app-base-url is not set");
            return Optional.empty();
        }
        URI uri;
        try {
            uri = URI.create(adminAppBaseUrl.trim());
        } catch (IllegalArgumentException e) {
            log.warn("Admin passkeys are off: app.email.admin-app-base-url is not a URL");
            return Optional.empty();
        }
        String scheme = uri.getScheme();
        String host = uri.getHost();
        boolean secure = "https".equalsIgnoreCase(scheme);
        boolean local = "http".equalsIgnoreCase(scheme) && "localhost".equalsIgnoreCase(host);
        if (host == null || !(secure || local)) {
            // Browsers allow WebAuthn only on https, and on http://localhost for development.
            log.warn("Admin passkeys are off: the admin portal address is not https");
            return Optional.empty();
        }
        String origin = scheme.toLowerCase(java.util.Locale.ROOT) + "://" + host.toLowerCase(java.util.Locale.ROOT)
                + (uri.getPort() == -1 ? "" : ":" + uri.getPort());
        return Optional.of(RelyingParty.builder()
                .identity(RelyingPartyIdentity.builder().id(host.toLowerCase(java.util.Locale.ROOT))
                        .name("Fynora Admin").build())
                .credentialRepository(credentials)
                .origins(Set.of(origin))
                .build());
    }

    private RelyingParty rp() {
        return relyingParty.orElseThrow(() -> new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
                "Passkeys aren't available right now. Sign in with your password."));
    }

    @Transactional(readOnly = true)
    public List<PasskeyDto> list(UUID userId) {
        return passkeyRepository.findByUserIdOrderByCreatedAtAsc(userId).stream()
                .map(p -> new PasskeyDto(p.getId(), p.getName(), p.getCreatedAt(), p.getLastUsedAt(), p.isBackedUp()))
                .toList();
    }

    /** True when the admin portal can offer passkeys at all (the address is set and usable). */
    public boolean isAvailable() {
        return relyingParty.isPresent();
    }

    // ---------------------------------------------------------------------------------------
    // Adding a passkey
    // ---------------------------------------------------------------------------------------

    /**
     * Step 1 of adding a passkey. Both sign-in steps are proved again first
     * ({@link AdminMfaService#requireBothStepsForAdminChange}, its own transaction so a wrong code
     * is counted), because a passkey signs in on its own.
     */
    @Transactional
    public CeremonyResponse startRegistration(UUID userId, String currentPassword, String code, UUID actingAdminId) {
        RelyingParty rp = rp();
        User user = requireAdmin(userId);
        if (passkeyRepository.countByUserId(userId) >= MAX_PASSKEYS_PER_ACCOUNT) {
            throw new ApiException(HttpStatus.CONFLICT,
                    "This account already has " + MAX_PASSKEYS_PER_ACCOUNT + " passkeys. Remove one to add another.");
        }
        adminMfaService.requireBothStepsForAdminChange(userId, currentPassword, code, "passkey_add", actingAdminId);

        PublicKeyCredentialCreationOptions options = rp.startRegistration(StartRegistrationOptions.builder()
                .user(UserIdentity.builder()
                        .name(user.getEmail())
                        .displayName(displayNameOf(user))
                        .id(AdminPasskeyCredentials.userHandleOf(userId))
                        .build())
                .authenticatorSelection(AuthenticatorSelectionCriteria.builder()
                        .residentKey(ResidentKeyRequirement.REQUIRED)
                        .userVerification(UserVerificationRequirement.REQUIRED)
                        .build())
                .timeout(BROWSER_TIMEOUT_MS)
                .build());
        try {
            PasskeyCeremony ceremony = newCeremony(PasskeyCeremony.KIND_REGISTER, userId, options.toJson());
            return new CeremonyResponse(ceremony.getId(), publicKeyOf(options.toCredentialsCreateJson()));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Could not write the passkey request", e);
        }
    }

    /**
     * Step 2 of adding a passkey: the browser's answer, checked against the ceremony this same
     * account started. The ceremony is spent even when the answer is refused, so it cannot be
     * tried again.
     */
    @Transactional(noRollbackFor = ApiException.class)
    public PasskeyDto finishRegistration(UUID userId, UUID ceremonyId, JsonNode credential, String name,
                                         UUID actingAdminId) {
        RelyingParty rp = rp();
        User user = requireAdmin(userId);
        PasskeyCeremony ceremony = claim(ceremonyId, PasskeyCeremony.KIND_REGISTER);
        if (!userId.equals(ceremony.getUserId())) {
            throw expired();
        }
        String cleanName = name == null ? "" : name.trim();
        if (cleanName.isEmpty() || cleanName.length() > 60) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Give the passkey a name of up to 60 characters.");
        }
        RegistrationResult result;
        try {
            PublicKeyCredentialCreationOptions request = PublicKeyCredentialCreationOptions.fromJson(ceremony.getRequestJson());
            result = rp.finishRegistration(FinishRegistrationOptions.builder()
                    .request(request)
                    .response(PublicKeyCredential.parseRegistrationResponseJson(objectMapper.writeValueAsString(credential)))
                    .build());
        } catch (RegistrationFailedException | IOException | RuntimeException e) {
            log.info("Passkey not added: userId={} reason={}: {}", userId, e.getClass().getSimpleName(), e.getMessage());
            auditService.recordEvenOnRollback(userId, "ADMIN_PASSKEY_ADD_FAILED", "User", userId,
                    requestMetadata.addTo(new HashMap<>(Map.of("reason", e.getClass().getSimpleName(), "actorId", actingAdminId.toString()))));
            throw new ApiException(HttpStatus.BAD_REQUEST, "That passkey couldn't be added. Try again.");
        }
        if (!result.isUserVerified()) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                    "Your device didn't ask for your fingerprint, face or PIN, so the passkey wasn't added.");
        }
        byte[] credentialId = result.getKeyId().getId().getBytes();
        if (passkeyRepository.findByCredentialId(credentialId).isPresent()) {
            throw new ApiException(HttpStatus.CONFLICT, "This passkey is already on an account.");
        }

        AdminPasskey passkey = new AdminPasskey();
        passkey.setUserId(userId);
        passkey.setCredentialId(credentialId);
        passkey.setPublicKeyCose(result.getPublicKeyCose().getBytes());
        passkey.setSignatureCount(result.getSignatureCount());
        passkey.setUserHandle(AdminPasskeyCredentials.userHandleOf(userId).getBytes());
        passkey.setName(cleanName);
        passkey.setBackupEligible(result.isBackupEligible());
        passkey.setBackedUp(result.isBackedUp());
        passkeyRepository.save(passkey);

        auditService.record(userId, "ADMIN_PASSKEY_ADDED", "User", userId,
                requestMetadata.addTo(new HashMap<>(Map.of("passkeyId", passkey.getId().toString(),
                        "synced", result.isBackedUp(), "actorId", actingAdminId.toString()))));
        notifyOwner(user, EmailProvider.TwoStepChange.PASSKEY_ADDED);
        return new PasskeyDto(passkey.getId(), passkey.getName(), passkey.getCreatedAt(), null, passkey.isBackedUp());
    }

    /** Removes one of the account's own passkeys. Another account's passkey id is a 404, the same
     *  answer as one that does not exist. */
    @Transactional
    public void remove(UUID userId, UUID passkeyId, UUID actingAdminId) {
        User user = requireAdmin(userId);
        AdminPasskey passkey = passkeyRepository.findByIdAndUserId(passkeyId, userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Passkey not found."));
        passkeyRepository.delete(passkey);
        auditService.record(userId, "ADMIN_PASSKEY_REMOVED", "User", userId,
                requestMetadata.addTo(new HashMap<>(Map.of("passkeyId", passkeyId.toString(), "actorId", actingAdminId.toString()))));
        notifyOwner(user, EmailProvider.TwoStepChange.PASSKEY_REMOVED);
    }

    /** Every passkey of an account, gone, with any passkey set-up still in progress: when the
     *  account is retired. Joins the caller's transaction. Returns how many passkeys there were. */
    public int removeAllFor(UUID userId) {
        ceremonyRepository.deleteByUserId(userId);
        return passkeyRepository.deleteAllForUser(userId);
    }

    // ---------------------------------------------------------------------------------------
    // Signing in with a passkey
    // ---------------------------------------------------------------------------------------

    /** Step 1 of signing in. No account is named: the browser lists the passkeys it holds for the
     *  admin portal, and the one chosen says whose it is. */
    @Transactional
    public CeremonyResponse startSignIn() {
        RelyingParty rp = rp();
        AssertionRequest request = rp.startAssertion(StartAssertionOptions.builder()
                .userVerification(UserVerificationRequirement.REQUIRED)
                .timeout(BROWSER_TIMEOUT_MS)
                .build());
        try {
            PasskeyCeremony ceremony = newCeremony(PasskeyCeremony.KIND_SIGN_IN, null, request.toJson());
            return new CeremonyResponse(ceremony.getId(), publicKeyOf(request.toCredentialsGetJson()));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Could not write the passkey request", e);
        }
    }

    /**
     * Step 2 of signing in: checks the browser's answer and returns the account it proves, with
     * the passkey's use recorded. Joins the caller's transaction ({@code AuthService
     * .loginWithPasskey}), which goes on to the account-status gate and the session. Every refusal
     * is the same 401, so a caller learns nothing about which passkeys or accounts exist.
     */
    public User verifySignIn(UUID ceremonyId, JsonNode credential) {
        RelyingParty rp = rp();
        PasskeyCeremony ceremony = claim(ceremonyId, PasskeyCeremony.KIND_SIGN_IN);
        AssertionResult result;
        try {
            result = rp.finishAssertion(FinishAssertionOptions.builder()
                    .request(AssertionRequest.fromJson(ceremony.getRequestJson()))
                    .response(PublicKeyCredential.parseAssertionResponseJson(objectMapper.writeValueAsString(credential)))
                    .build());
        } catch (AssertionFailedException | IOException | RuntimeException e) {
            log.info("Passkey sign-in refused: reason={}: {}", e.getClass().getSimpleName(), e.getMessage());
            throw signInRefused();
        }
        if (!result.isSuccess() || !result.isUserVerified()) {
            log.info("Passkey sign-in refused: success={} userVerified={}", result.isSuccess(), result.isUserVerified());
            throw signInRefused();
        }
        AdminPasskey passkey = passkeyRepository.findByCredentialId(result.getCredential().getCredentialId().getBytes())
                .orElseThrow(AdminPasskeyService::signInRefused);
        User user = userRepository.findById(passkey.getUserId())
                .filter(u -> User.SCOPE_ADMIN.equalsIgnoreCase(u.getAccountScope()))
                .orElseThrow(AdminPasskeyService::signInRefused);
        passkey.setSignatureCount(result.getSignatureCount());
        passkey.setBackedUp(result.isBackedUp());
        passkey.setLastUsedAt(Instant.now());
        passkeyRepository.save(passkey);
        return user;
    }

    // ---------------------------------------------------------------------------------------

    private PasskeyCeremony newCeremony(String kind, UUID userId, String requestJson) {
        Instant now = Instant.now();
        ceremonyRepository.deleteExpiredBefore(now);
        PasskeyCeremony ceremony = new PasskeyCeremony();
        ceremony.setKind(kind);
        ceremony.setUserId(userId);
        ceremony.setRequestJson(requestJson);
        ceremony.setExpiresAt(now.plus(CEREMONY_TTL));
        return ceremonyRepository.save(ceremony);
    }

    /** Spends the ceremony, or refuses: unknown, already used, expired, or of the other kind. */
    private PasskeyCeremony claim(UUID ceremonyId, String kind) {
        if (ceremonyId == null || ceremonyRepository.claim(ceremonyId, kind, Instant.now()) != 1) {
            throw PasskeyCeremony.KIND_SIGN_IN.equals(kind) ? signInRefused() : expired();
        }
        return ceremonyRepository.findById(ceremonyId).orElseThrow(this::expired);
    }

    private JsonNode publicKeyOf(String credentialsJson) throws JsonProcessingException {
        // The library writes {"publicKey": {...}}, the argument navigator.credentials takes; the
        // admin portal's WebAuthn helper takes the inner object.
        return objectMapper.readTree(credentialsJson).get("publicKey");
    }

    private User requireAdmin(UUID userId) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "User not found"));
        if (!User.SCOPE_ADMIN.equalsIgnoreCase(user.getAccountScope())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Passkeys are for admin accounts only.");
        }
        return user;
    }

    private static String displayNameOf(User user) {
        String name = user.getFullName();
        return (name == null || name.isBlank()) ? user.getEmail() : name;
    }

    private ApiException expired() {
        return new ApiException(HttpStatus.BAD_REQUEST, "That took too long. Start adding the passkey again.");
    }

    private static ApiException signInRefused() {
        return new ApiException(HttpStatus.UNAUTHORIZED,
                "That passkey didn't work. Try again, or sign in with your password.");
    }

    private void notifyOwner(User user, EmailProvider.TwoStepChange change) {
        if (!user.isEmailVerified()) return;
        UUID userId = user.getId();
        String email = user.getEmail();
        Instant at = Instant.now();
        String device = requestMetadata.device();
        String ip = requestMetadata.ip();
        AfterCommit.run("passkey changed email", () -> authEmailExecutor.execute(() -> {
            EmailResult sent = emailProvider.sendTwoStepChangedEmail(email, change, at, device, ip);
            auditService.recordEvenOnRollback(userId, "EMAIL_SENT", "User", userId, Map.of(
                    "type", change.name().toLowerCase(java.util.Locale.ROOT),
                    "provider", sent.provider().name(), "success", sent.success()));
        }));
    }
}
