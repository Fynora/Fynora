package com.finora.service;

/**
 * Abstraction over "prove this phone number is really controlled by whoever's calling" -- callers
 * (AuthService, PasswordChangeService, ProductionConfigValidator) depend on this interface, never
 * on which real identity provider is behind it. Firebase Phone Authentication is the only
 * implementation today ({@link FirebasePhoneVerificationProvider}), but nothing about the callers
 * assumes that: if Firebase's pricing, policy, or capabilities ever change, a replacement
 * implementation is the only thing that needs to change, not the authentication flows that depend
 * on this.
 */
public interface PhoneVerificationProvider {

    boolean isConfigured();

    /**
     * What a verified token proves: the phone number, and a key naming this one verification (one
     * code entry), so that it can be spent once with {@link #spend}.
     *
     * @param phoneNumber the E.164 number (e.g. {@code "+910000000000"}) the holder proved control of
     * @param proofKey    the same for every token from one code entry, different for the next one;
     *                    at most 64 characters, and never the token or the number itself
     */
    record VerifiedPhone(String phoneNumber, String proofKey) {}

    /**
     * Checks the token. Callers MUST still compare {@link VerifiedPhone#phoneNumber()} against the
     * account's own stored phone number themselves -- a valid token only proves "someone verified
     * this specific phone number," never "this is the right account's phone number." Throws for an
     * invalid/expired token, or one that doesn't carry a verifiable phone number at all.
     *
     * <p>Then, at the point the flow succeeds and inside its transaction, the caller calls
     * {@link #spend}. Not before: a flow that refuses after this check (a wrong account, a weak new
     * password) must leave the verification usable, because the clients send the same token again.
     */
    VerifiedPhone verifyPhone(String idToken);

    /**
     * Marks this verification used (FYN-09). Must run inside the caller's transaction, so a flow
     * that fails later leaves it unspent. Throws ApiException (401) if it was already used.
     */
    void spend(VerifiedPhone proof);

    /**
     * Deletes the provider's own record of a phone number. Verifying a number through the provider
     * leaves that record on the provider's side (Firebase keeps one user per verified number), and
     * it outlives the Fynora account unless something removes it.
     *
     * @param e164PhoneNumber the number in E.164 form, as {@code verifyPhone} returns it
     * @return {@code true} if a record was found and deleted, {@code false} if the provider held none
     * @throws RuntimeException if the provider could not be asked or refused; nothing is deleted then
     */
    boolean deleteIdentityForPhoneNumber(String e164PhoneNumber);

    /** One phone-only record the provider holds: the number, and the later of when it was created
     *  and when it was last signed in with. */
    record PhoneIdentity(String e164PhoneNumber, java.time.Instant lastActiveAt) {}

    /**
     * Every phone-only record the provider holds. A record that also carries anything other than a
     * phone number (an email, say) is left out: Fynora's phone verification never creates one, so
     * it is not this service's to judge.
     *
     * @throws RuntimeException if the provider could not be read
     */
    java.util.List<PhoneIdentity> listPhoneIdentities();
}
