package com.finora.observability;

import org.springframework.beans.factory.support.AbstractBeanDefinition;
import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;

/**
 * Closing one test app must not switch Sentry off for the others in the same JVM.
 *
 * <p>Sentry's Spring bean is a handle on one JVM-wide client, and Spring closes it with the app. In
 * production there is one app, so that is right. Under test Spring keeps a limited number of apps
 * open and closes the oldest to make room, straight after the next test's app has started: with every
 * integration test in one JVM, all tests that wait for a Sentry report then got none.
 *
 * <p>Applied to every test app through {@code META-INF/spring.factories} in the test resources. A
 * test that turns Sentry on turns it off itself, with {@code Sentry.close()}. If a Sentry upgrade
 * renames the bean, {@link SentryStaysOnWhenAnotherAppClosesIT} fails.
 */
public final class KeepSentryOpenInTests implements ApplicationContextInitializer<ConfigurableApplicationContext> {

    private static final String SENTRY_BEAN = "sentryHub";

    @Override
    public void initialize(ConfigurableApplicationContext app) {
        app.addBeanFactoryPostProcessor(beans -> {
            if (beans.containsBeanDefinition(SENTRY_BEAN)
                    && beans.getBeanDefinition(SENTRY_BEAN) instanceof AbstractBeanDefinition sentry) {
                sentry.setDestroyMethodName("");
            }
        });
    }
}
