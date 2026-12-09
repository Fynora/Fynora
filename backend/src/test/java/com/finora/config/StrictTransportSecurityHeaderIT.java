package com.finora.config;

import com.finora.AbstractIntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.test.web.servlet.MockMvc;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Pins the Strict-Transport-Security header the API sends (FYN-14), through the real security
 * filter chain rather than by reading {@link SecurityConfig}'s source.
 *
 * <p>Two years (63072000 s), {@code includeSubDomains} kept as it was, and no {@code preload}:
 * adding {@code preload}, or submitting the domain to the browser preload list, is the owner's
 * decision and is hard to undo.
 *
 * <p>Spring Security only writes HSTS on a secure request, so the secure case and the plain-HTTP
 * case are both asserted: the first proves the value, the second that the header is not sent where
 * browsers would ignore it anyway.
 *
 * <p>Cloudflare's zone-level HSTS setting, when it is on, replaces this header at the edge, so the
 * live value can differ from what this test pins.
 */
@AutoConfigureMockMvc
class StrictTransportSecurityHeaderIT extends AbstractIntegrationTest {

    @Autowired private MockMvc mockMvc;

    @Test
    void secureRequestGetsTwoYearHstsWithSubdomainsAndNoPreload() throws Exception {
        mockMvc.perform(get("/health").secure(true))
                .andExpect(status().isOk())
                .andExpect(header().string("Strict-Transport-Security",
                        "max-age=63072000 ; includeSubDomains"));
    }

    @Test
    void plainHttpRequestGetsNoHstsHeader() throws Exception {
        mockMvc.perform(get("/health"))
                .andExpect(status().isOk())
                .andExpect(header().doesNotExist("Strict-Transport-Security"));
    }
}
