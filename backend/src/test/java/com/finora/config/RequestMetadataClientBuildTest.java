package com.finora.config;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/** FYN-17. The app build written on each sign-in log line. */
class RequestMetadataClientBuildTest {

    private static String clientBuild(String platform, String version) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        if (platform != null) request.addHeader("X-Client-Platform", platform);
        if (version != null) request.addHeader("X-App-Version", version);
        return new RequestMetadata(request, mock(ClientIpResolver.class)).clientBuild();
    }

    @Test
    void readsThePlatformAndVersionTheAppSends() {
        assertThat(clientBuild("MOBILE_IOS", "1.2.4")).isEqualTo("MOBILE_IOS 1.2.4");
        assertThat(clientBuild("WEB", " a1b2c3d ")).isEqualTo("WEB a1b2c3d");
    }

    @Test
    void saysUnknownForAMissingHeader() {
        assertThat(clientBuild(null, null)).isEqualTo("unknown unknown");
        assertThat(clientBuild("MOBILE_ANDROID", "")).isEqualTo("MOBILE_ANDROID unknown");
    }

    @Test
    void neverCopiesAnythingThatCouldForgeALogLine() {
        assertThat(clientBuild("WEB\nERROR forged", "1.0\r\nINFO forged")).isEqualTo("unknown unknown");
        assertThat(clientBuild("MOBILE_IOS", "1.0 extra words")).isEqualTo("MOBILE_IOS unknown");
        assertThat(clientBuild("MOBILE_IOS", "x".repeat(33))).isEqualTo("MOBILE_IOS unknown");
    }
}
