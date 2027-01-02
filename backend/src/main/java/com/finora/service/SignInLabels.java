package com.finora.service;

import com.finora.config.RequestMetadata;
import com.finora.entity.ClientPlatform;
import com.finora.support.ClientIdentity;
import org.springframework.stereotype.Component;

/**
 * What to call the device and browser of the current request in a message to the account's owner.
 *
 * <p>The phone app does not send a browser's user agent, so worked out from that alone a request
 * from the app read "Device: Other. Browser: Other", which tells the owner nothing. The app says
 * which platform it is in its own header, and that is used for the label here.
 *
 * <p>The header is the client's own claim ({@link ClientIdentity}). That is acceptable for a
 * label in a message: it decides nothing.
 *
 * <p>Read on the request's own thread, before any after-commit work. Null where the request carried
 * nothing to work a label out from.
 */
@Component
public class SignInLabels {

    /** What a request from either phone app is called. */
    static final String APP = "Fynora app";

    private final RequestMetadata requestMetadata;
    private final ClientIdentity clientIdentity;

    public SignInLabels(RequestMetadata requestMetadata, ClientIdentity clientIdentity) {
        this.requestMetadata = requestMetadata;
        this.clientIdentity = clientIdentity;
    }

    public String device() {
        return switch (platform()) {
            case MOBILE_ANDROID -> "Android phone";
            case MOBILE_IOS -> "iPhone";
            case WEB -> requestMetadata.device();
        };
    }

    public String appOrBrowser() {
        return switch (platform()) {
            case MOBILE_ANDROID, MOBILE_IOS -> APP;
            case WEB -> requestMetadata.browser();
        };
    }

    private ClientPlatform platform() {
        try {
            ClientPlatform platform = clientIdentity.platform();
            return platform == null ? ClientPlatform.WEB : platform;
        } catch (RuntimeException e) {
            return ClientPlatform.WEB;
        }
    }
}
