package com.finora.service;

import com.finora.config.RequestMetadata;
import com.finora.entity.User;
import com.finora.notification.api.NotificationRequest;
import com.finora.notification.api.NotificationService;
import com.finora.notification.domain.NotificationCategory;
import com.finora.notification.domain.NotificationChannel;
import com.finora.notification.domain.NotificationPriority;
import com.finora.notification.domain.NotificationType;
import com.finora.entity.ClientPlatform;
import com.finora.support.ClientIdentity;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.EnumSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Tells the owner of an account that it was just signed in to.
 *
 * <p>Before this, a sign-in the owner did not make was visible in one place: the device list in
 * Settings, to someone who thought to look. A stolen password or one phished code gave a session
 * the owner had no reason to know about. This sends an email and a push on a sign-in from a browser
 * or device the account has not recently signed in on, with the device, browser, address and time,
 * and what to do if it was not them.
 *
 * <h2>Not for a browser this account already signs in on</h2>
 *
 * <p>The first version (2026-11-20) alerted every sign-in, because the server had no way to tell a
 * returning browser from a new one: only labels such as "Chrome" on "Mac", which anyone on the same
 * kind of browser shares, and an IP address that changes on its own. The owner then got an email
 * every time they signed in on their own laptop. Now each browser that signs in is given a random
 * token in an HttpOnly cookie, and a sign-in that presents this account's token from a sign-in in
 * the last 30 days is not alerted. Every other sign-in is: another device, another browser, cleared
 * cookies, a private window. {@link KnownSignInBrowsers} says exactly what counts as the same
 * browser, and when one is forgotten.
 *
 * <p>The phone app is treated the same way: if its HTTP client keeps the cookie, a phone signing in
 * again is recognised like a browser; if it does not, its sign-ins (rare, after its 90-day session
 * ends) are alerted every time, as before. Which of the two happens was not checked when this was
 * written; both are on the safe side.
 *
 * <h2>What else does not send one</h2>
 *
 * <ul>
 *   <li>Signing up. The person is creating the account; there is no earlier owner to tell.</li>
 *   <li>A token refresh. That continues a session; it does not begin one.</li>
 * </ul>
 *
 * <p>The session a suspended customer is given for the suspended screen DOES send one. It is a
 * refusal, but whoever holds it has proved the account's password and can read why the account is
 * suspended and download its data, which is what the owner needs to hear about.
 *
 * <h2>The email goes only to a verified address</h2>
 *
 * <p>Anyone can register an account with an address that is not theirs and leave it unverified.
 * Each of their sign-ins would then put this mail in a stranger's inbox. The account-locked mail
 * refuses an unverified address for the same reason. The push is unaffected: it goes to phones
 * already signed in to the account.
 *
 * <h2>It can never fail a sign-in</h2>
 *
 * <p>{@link NotificationService#request} does not throw and writes its rows in the caller's
 * transaction, so the alert is recorded together with the session it is about and sent after that
 * commits. Everything this class does before that call is caught too. A sign-in that works but
 * tells nobody is a smaller failure than a sign-in that is refused because an alert could not be
 * written.
 *
 * <p>The known-browser check also writes in the caller's transaction (a sign-in that rolls back must
 * not leave its browser remembered), and its exceptions are caught too. Like the alert rows, a
 * database error there would still spoil that transaction; its only write that could conflict, the
 * (account, token hash) pair, uses a freshly drawn 256-bit token, so the realistic causes are ones
 * that would fail the session row as well.
 */
@Service
public class SignInAlertNotifier {

    private static final Logger log = LoggerFactory.getLogger(SignInAlertNotifier.class);

    private static final ZoneId INDIA = ZoneId.of("Asia/Kolkata");
    private static final DateTimeFormatter WHEN =
            DateTimeFormatter.ofPattern("d MMM yyyy, h:mm a", Locale.ENGLISH);

    /** What the message says where the request carried nothing to work a label out from. */
    static final String UNKNOWN = "Unknown";

    private final NotificationService notificationService;
    private final RequestMetadata requestMetadata;
    private final ClientIdentity clientIdentity;
    private final KnownSignInBrowsers knownSignInBrowsers;
    private final boolean enabled;

    public SignInAlertNotifier(NotificationService notificationService, RequestMetadata requestMetadata,
                               ClientIdentity clientIdentity, KnownSignInBrowsers knownSignInBrowsers,
                               @Value("${app.security.sign-in-alert-enabled:true}") boolean enabled) {
        this.notificationService = notificationService;
        this.requestMetadata = requestMetadata;
        this.clientIdentity = clientIdentity;
        this.knownSignInBrowsers = knownSignInBrowsers;
        this.enabled = enabled;
    }

    /**
     * @param user      the account that was signed in to
     * @param sessionId the session that sign-in created; one alert per session
     */
    public void signedIn(User user, UUID sessionId) {
        if (!enabled) return;
        if (alreadyKnown(user, sessionId)) return;
        try {
            Set<NotificationChannel> channels = EnumSet.of(NotificationChannel.PUSH);
            if (user.isEmailVerified()) {
                channels.add(NotificationChannel.EMAIL);
            }
            notificationService.request(NotificationRequest.of(
                    user.getId(),
                    NotificationType.NEW_SIGN_IN,
                    NotificationCategory.SECURITY,
                    NotificationPriority.HIGH,
                    "NEW_SIGN_IN_" + sessionId,
                    channels,
                    Map.of("device", device(platform()),
                            "browser", appOrBrowser(platform()),
                            "ip", orUnknown(requestMetadata.ip()),
                            "time", formatted(Instant.now()))));
        } catch (RuntimeException e) {
            log.error("Could not queue the sign-in alert for user {}", user.getId(), e);
        }
    }

    /**
     * Whether this is a browser the account already signs in on. Asked even when the alert itself
     * would then fail, so the browser is remembered either way. Anything going wrong here counts as
     * NOT known: a failure must cost an extra email, never a missing one.
     */
    private boolean alreadyKnown(User user, UUID sessionId) {
        try {
            return knownSignInBrowsers.signedIn(user.getId(), user.getAccountScope(), sessionId);
        } catch (RuntimeException e) {
            log.error("Could not check whether user {} signed in on a known browser; alerting", user.getId(), e);
            return false;
        }
    }

    /**
     * The phone app does not send a browser's user agent, so worked out from that alone a sign-in
     * from the app read "Device: Other. Browser: Other", which tells the owner nothing. The app says
     * which platform it is in its own header, and that is used for the label here.
     *
     * <p>The header is the client's own claim ({@link ClientIdentity}). That is acceptable for a
     * label in a message: it decides nothing, and someone who lies about it still causes the alert,
     * with the real address and time on it.
     */
    private ClientPlatform platform() {
        try {
            ClientPlatform platform = clientIdentity.platform();
            return platform == null ? ClientPlatform.WEB : platform;
        } catch (RuntimeException e) {
            return ClientPlatform.WEB;
        }
    }

    private String device(ClientPlatform platform) {
        return switch (platform) {
            case MOBILE_ANDROID -> "Android phone";
            case MOBILE_IOS -> "iPhone";
            case WEB -> orUnknown(requestMetadata.device());
        };
    }

    private String appOrBrowser(ClientPlatform platform) {
        return switch (platform) {
            case MOBILE_ANDROID, MOBILE_IOS -> "Fynora app";
            case WEB -> orUnknown(requestMetadata.browser());
        };
    }

    static String formatted(Instant when) {
        return WHEN.format(when.atZone(INDIA)) + " IST";
    }

    private static String orUnknown(String value) {
        return value == null || value.isBlank() ? UNKNOWN : value;
    }
}
