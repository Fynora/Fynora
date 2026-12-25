package com.finora.observability;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.lang.NonNull;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

/**
 * Reports a failure in a filter, such as the sign-in check. {@code GlobalExceptionHandler} answers
 * only what a controller throws, so one of these reaches the server itself, which logs it and
 * answers 500. Passes the failure on unchanged. Just inside {@code CorrelationIdFilter}, so the
 * report carries the request id.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 1)
public class UnansweredFailureFilter extends OncePerRequestFilter {

    @Override
    protected void doFilterInternal(@NonNull HttpServletRequest request, @NonNull HttpServletResponse response,
                                    @NonNull FilterChain chain) throws ServletException, IOException {
        try {
            chain.doFilter(request, response);
        } catch (ServletException | IOException | RuntimeException | Error e) {
            RequestFailureReporter.report(e, request, "INTERNAL_ERROR");
            throw e;
        }
    }
}
