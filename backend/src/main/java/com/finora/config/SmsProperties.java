package com.finora.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.context.annotation.Configuration;

/**
 * 2Factor sends two kinds of text (TWO_FACTOR_API_KEY): the real-time transaction alert, and the
 * notice to a phone number that has just been replaced on an account (ContactChangeNotifier).
 * Never authentication OTPs, which are Firebase Phone Authentication's job (see
 * PhoneVerificationProvider's own doc comment). Unlike RESEND_API_KEY, this is NOT a hard
 * boot-time requirement in prod -- an unconfigured deployment means both texts silently no-op
 * (NoOpSmsProvider). That is a degraded notification and not a security gap: a phone number
 * change is always also announced by email, which IS a boot-time requirement.
 */
@Configuration
@ConfigurationProperties(prefix = "app.sms.two-factor")
public class SmsProperties {

    private String apiKey;

    public String getTwoFactorApiKey() { return apiKey; }
    public void setApiKey(String apiKey) { this.apiKey = apiKey; }
}
