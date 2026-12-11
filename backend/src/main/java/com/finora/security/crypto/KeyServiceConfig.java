package com.finora.security.crypto;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Chooses the {@link KeyUnwrapper} {@link EnvironmentKeyProvider} is built with (FYN-06).
 *
 * <p>Off (the default): {@link KeyUnwrapper#DISABLED}, and keys come from the environment exactly as
 * before. On: Google Cloud KMS, built from {@code finora.security.encryption.kms.*}; a missing key
 * name or credential stops startup with a message naming the variable.
 */
@Configuration
public class KeyServiceConfig {

    @Bean
    KeyUnwrapper keyUnwrapper(CryptoProperties properties) {
        CryptoProperties.Kms kms = properties.getKms();
        if (kms == null || !kms.isEnabled()) {
            return KeyUnwrapper.DISABLED;
        }
        return GoogleCloudKmsKeyUnwrapper.fromProperties(kms);
    }
}
