package com.finora.people;

import com.finora.security.UserActivityInterceptor;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.lang.NonNull;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import java.util.UUID;

/**
 * Makes the splits a repeat owes (people spec Part 7c) at the start of the owner's own request, before
 * anything reads their figures.
 *
 * <p>Here and not inside the ledger read: admin pages (a customer's analytics, the insights explorer,
 * platform analytics) and system passes (recurring detection after a delete) read the ledger too. A
 * split made there would change a customer's bills because someone else looked at them, and its audit
 * entry would name the customer as the one who acted. Only user-portal accounts count, as in
 * {@link UserActivityInterceptor}; an admin-portal request makes nothing.
 *
 * <p>Runs before the handler, outside any transaction, so it never waits on a lock the request's own
 * write holds. A failure never fails the request: the bill stays unsplit and the next request tries again.
 */
@Component
public class SplitRepeatInterceptor implements HandlerInterceptor {

    private static final Logger log = LoggerFactory.getLogger(SplitRepeatInterceptor.class);

    private final SplitRepeatService repeats;

    public SplitRepeatInterceptor(SplitRepeatService repeats) {
        this.repeats = repeats;
    }

    @Override
    public boolean preHandle(@NonNull HttpServletRequest request, @NonNull HttpServletResponse response,
                             @NonNull Object handler) {
        UUID userId = UserActivityInterceptor.userPortalUserId();
        if (userId == null) return true;
        try {
            repeats.apply(userId);
        } catch (RuntimeException e) {
            log.warn("Repeated splits were not applied for a user; the request is unaffected.", e);
        }
        return true;
    }
}
