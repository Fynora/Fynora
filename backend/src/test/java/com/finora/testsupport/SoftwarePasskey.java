package com.finora.testsupport;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.dataformat.cbor.CBORFactory;
import com.fasterxml.jackson.dataformat.cbor.CBORGenerator;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigInteger;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;

/**
 * A passkey made in software, for tests: it answers the WebAuthn options the server sends exactly
 * as a browser's authenticator would (ES256 key, "none" attestation, user present and verified),
 * so the server's real checks run against real signatures. Each call to {@link #register} makes a
 * new key; {@link #signIn} signs with it.
 *
 * <p>Knobs for the refusal tests: {@link #userVerified} (the device skipped the fingerprint or PIN)
 * and {@link #origin} (a page on another site asked).
 */
public final class SoftwarePasskey {

    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder B64D = Base64.getUrlDecoder();
    private static final ObjectMapper MAPPER = new ObjectMapper();

    public String origin;
    public boolean userVerified = true;

    private KeyPair keyPair;
    private byte[] credentialId;
    private byte[] userHandle;
    private String rpId;
    private int counter;

    public SoftwarePasskey(String origin) {
        this.origin = origin;
    }

    public byte[] credentialId() {
        return credentialId;
    }

    /** Answers {@code navigator.credentials.create({publicKey: options})}. */
    public ObjectNode register(JsonNode options) throws Exception {
        rpId = options.at("/rp/id").asText();
        userHandle = B64D.decode(options.at("/user/id").asText());
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        keyPair = generator.generateKeyPair();
        credentialId = new byte[16];
        new SecureRandom().nextBytes(credentialId);

        byte[] clientData = clientData("webauthn.create", options.get("challenge").asText());
        ByteArrayOutputStream authData = new ByteArrayOutputStream();
        authData.write(sha256(rpId.getBytes(StandardCharsets.UTF_8)));
        authData.write(flags(true));
        authData.write(ByteBuffer.allocate(4).putInt(counter).array());
        authData.write(new byte[16]); // AAGUID: none
        authData.write(ByteBuffer.allocate(2).putShort((short) credentialId.length).array());
        authData.write(credentialId);
        authData.write(coseKey((ECPublicKey) keyPair.getPublic()));

        ByteArrayOutputStream attestation = new ByteArrayOutputStream();
        try (CBORGenerator cbor = new CBORFactory().createGenerator(attestation)) {
            cbor.writeStartObject();
            cbor.writeStringField("fmt", "none");
            cbor.writeFieldName("attStmt");
            cbor.writeStartObject();
            cbor.writeEndObject();
            cbor.writeFieldName("authData");
            cbor.writeBinary(authData.toByteArray());
            cbor.writeEndObject();
        }

        ObjectNode response = MAPPER.createObjectNode();
        response.put("clientDataJSON", B64.encodeToString(clientData));
        response.put("attestationObject", B64.encodeToString(attestation.toByteArray()));
        return credential(response);
    }

    /** Answers {@code navigator.credentials.get({publicKey: options})} with the key made by
     *  {@link #register}. */
    public ObjectNode signIn(JsonNode options) throws Exception {
        counter++;
        byte[] clientData = clientData("webauthn.get", options.get("challenge").asText());
        ByteArrayOutputStream authData = new ByteArrayOutputStream();
        authData.write(sha256(rpId.getBytes(StandardCharsets.UTF_8)));
        authData.write(flags(false));
        authData.write(ByteBuffer.allocate(4).putInt(counter).array());
        byte[] authenticatorData = authData.toByteArray();

        Signature signer = Signature.getInstance("SHA256withECDSA");
        signer.initSign(keyPair.getPrivate());
        signer.update(authenticatorData);
        signer.update(sha256(clientData));

        ObjectNode response = MAPPER.createObjectNode();
        response.put("clientDataJSON", B64.encodeToString(clientData));
        response.put("authenticatorData", B64.encodeToString(authenticatorData));
        response.put("signature", B64.encodeToString(signer.sign()));
        response.put("userHandle", B64.encodeToString(userHandle));
        return credential(response);
    }

    private ObjectNode credential(ObjectNode response) {
        ObjectNode credential = MAPPER.createObjectNode();
        credential.put("id", B64.encodeToString(credentialId));
        credential.put("rawId", B64.encodeToString(credentialId));
        credential.put("type", "public-key");
        credential.set("response", response);
        credential.set("clientExtensionResults", MAPPER.createObjectNode());
        return credential;
    }

    private byte[] clientData(String type, String challenge) throws IOException {
        ObjectNode data = MAPPER.createObjectNode();
        data.put("type", type);
        data.put("challenge", challenge);
        data.put("origin", origin);
        data.put("crossOrigin", false);
        return MAPPER.writeValueAsBytes(data);
    }

    /** UP always; UV unless switched off; AT (attested credential data) on registration. */
    private int flags(boolean attested) {
        int flags = 0x01;
        if (userVerified) flags |= 0x04;
        if (attested) flags |= 0x40;
        return flags;
    }

    private static byte[] coseKey(ECPublicKey key) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (CBORGenerator cbor = new CBORFactory().createGenerator(out)) {
            cbor.writeStartObject();
            cbor.writeFieldId(1);   // kty
            cbor.writeNumber(2);    // EC2
            cbor.writeFieldId(3);   // alg
            cbor.writeNumber(-7);   // ES256
            cbor.writeFieldId(-1);  // crv
            cbor.writeNumber(1);    // P-256
            cbor.writeFieldId(-2);  // x
            cbor.writeBinary(fixed32(key.getW().getAffineX()));
            cbor.writeFieldId(-3);  // y
            cbor.writeBinary(fixed32(key.getW().getAffineY()));
            cbor.writeEndObject();
        }
        return out.toByteArray();
    }

    private static byte[] fixed32(BigInteger value) {
        byte[] raw = value.toByteArray();
        if (raw.length == 32) return raw;
        byte[] out = new byte[32];
        if (raw.length > 32) {
            System.arraycopy(raw, raw.length - 32, out, 0, 32);
        } else {
            System.arraycopy(raw, 0, out, 32 - raw.length, raw.length);
        }
        return out;
    }

    private static byte[] sha256(byte[] data) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(data);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
