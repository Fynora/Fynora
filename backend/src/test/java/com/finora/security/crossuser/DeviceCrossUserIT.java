package com.finora.security.crossuser;

import com.finora.entity.RefreshToken;
import com.finora.repository.RefreshTokenRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** FYN-16: {@code DeviceController}, {@code DELETE /api/v1/users/me/devices/{id}} (sign a device out). */
class DeviceCrossUserIT extends CrossUserRefusalSupport {

    @Autowired private RefreshTokenRepository refreshTokens;

    private RefreshToken ownersOtherDevice;

    @BeforeEach
    void storeASecondSessionForTheOwner() {
        RefreshToken token = new RefreshToken();
        token.setUserId(owner.getId());
        token.setTokenHash("cross-user-device-" + UUID.randomUUID());
        token.setExpiresAt(Instant.now().plus(Duration.ofDays(7)));
        ownersOtherDevice = refreshTokens.save(token);
    }

    @Test
    void anotherCustomerCannotSignTheOwnersDeviceOut() {
        assertRefused(call(intruder, HttpMethod.DELETE, "/api/v1/users/me/devices/" + ownersOtherDevice.getId()));

        assertThat(refreshTokens.findById(ownersOtherDevice.getId()).orElseThrow().getRevokedAt())
                .as("the owner's session is still live").isNull();
        assertReached(call(owner, HttpMethod.DELETE, "/api/v1/users/me/devices/" + ownersOtherDevice.getId()));
        assertThat(refreshTokens.findById(ownersOtherDevice.getId()).orElseThrow().getRevokedAt())
                .as("control: the owner's own request does end it").isNotNull();
    }
}
