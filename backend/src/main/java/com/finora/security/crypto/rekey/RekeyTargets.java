package com.finora.security.crypto.rekey;

import com.finora.security.crypto.EncryptionService;
import com.finora.security.crypto.KeyProvider;
import com.finora.security.crypto.rekey.ColumnRekeyTarget.Kind;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Every encrypted column, declared once. Stored statement files are {@link StoredObjectRekeyTarget}.
 *
 * <p>Adding an encrypted column means adding a line here; {@code RekeyTargetCoverageIT} fails
 * until it is done.
 */
@Configuration
public class RekeyTargets {

    private final JdbcTemplate jdbc;
    private final EncryptionService encryption;
    private final KeyProvider keys;

    public RekeyTargets(JdbcTemplate jdbc, EncryptionService encryption, KeyProvider keys) {
        this.jdbc = jdbc;
        this.encryption = encryption;
        this.keys = keys;
    }

    @Bean
    ColumnRekeyTarget statementPasswordRekeyTarget() {
        return text("statement_passwords", "encrypted_password", "encryption_key_id");
    }

    @Bean
    ColumnRekeyTarget adminTotpRekeyTarget() {
        return text("admin_totp_credentials", "encrypted_secret", "encryption_key_id");
    }

    @Bean
    ColumnRekeyTarget gmailRefreshTokenRekeyTarget() {
        return text("gmail_connections", "encrypted_refresh_token", "encryption_key_id");
    }

    /** Lives for minutes, between Google's redirect and the confirmation that follows it. Listed
     *  anyway: a rotation that waited for these to expire would have a window in which the count
     *  of values under the old key was not really zero. */
    @Bean
    ColumnRekeyTarget gmailParkedCodeRekeyTarget() {
        return text("gmail_oauth_states", "encrypted_code", "code_encryption_key_id");
    }

    @Bean
    ColumnRekeyTarget deviceTokenRekeyTarget() {
        return text("device_tokens", "encrypted_token", "encryption_key_id");
    }

    /** A staged upload keeps its bytes in the database, encrypted, until the customer imports it. */
    @Bean
    ColumnRekeyTarget stagedStatementRekeyTarget() {
        return new ColumnRekeyTarget("import_sessions", "file_content", "encryption_key_id", Kind.BINARY,
                jdbc, encryption, keys);
    }

    /** Customers' own data keys (FYN-05 phase 2), wrapped under the master. Rewrapping one changes
     *  the wrapping only: the customer key inside, and everything it encrypts, stays as it is. */
    @Bean
    ColumnRekeyTarget userDataKeyRekeyTarget() {
        return new ColumnRekeyTarget("user_data_keys", "wrapped_key", "encryption_key_id", Kind.BINARY,
                jdbc, encryption, keys);
    }

    private ColumnRekeyTarget text(String table, String ciphertextColumn, String keyIdColumn) {
        return new ColumnRekeyTarget(table, ciphertextColumn, keyIdColumn, Kind.TEXT, jdbc, encryption, keys);
    }
}
