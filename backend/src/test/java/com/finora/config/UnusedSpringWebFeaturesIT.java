package com.finora.config;

import com.finora.AbstractIntegrationTest;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.ApplicationContext;
import org.springframework.core.MethodParameter;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.method.annotation.ModelAttributeMethodProcessor;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.servlet.function.RouterFunction;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerAdapter;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Two parts of Spring MVC this backend must keep not using while it is on Spring Framework 6.2.
 *
 * <p>Both have a published hole whose only free fix is Spring Framework 7, and both are accepted in
 * scripts/check-dependency-advisories.py because nothing here uses them. This asks the running
 * application rather than trusting a search of the source.
 */
class UnusedSpringWebFeaturesIT extends AbstractIntegrationTest {

    @Autowired private ApplicationContext context;
    @Autowired private RequestMappingHandlerAdapter adapter;

    @Autowired
    @Qualifier("requestMappingHandlerMapping")
    private RequestMappingHandlerMapping handlerMapping;

    /**
     * GHSA-96vf-qc2m-7q49: a caller who can name the properties Spring fills in on an object can make
     * some lists grow without limit. Spring does that only for an argument its model-attribute
     * resolver handles, which includes any object argument with no annotation at all. JSON bodies are
     * read by Jackson and are not affected.
     */
    @Test
    void noRouteFillsInAnObjectFromRequestParameters() {
        List<HandlerMethodArgumentResolver> resolvers = adapter.getArgumentResolvers();
        List<String> bound = new ArrayList<>();
        int arguments = 0;
        for (HandlerMethod handler : handlerMapping.getHandlerMethods().values()) {
            for (MethodParameter argument : handler.getMethodParameters()) {
                arguments++;
                resolvers.stream().filter(resolver -> resolver.supportsParameter(argument)).findFirst()
                        .filter(ModelAttributeMethodProcessor.class::isInstance)
                        .ifPresent(resolver -> bound.add(handler + " argument " + argument.getParameterIndex()));
            }
        }

        // Guards against passing because nothing was asked.
        assertThat(arguments).isGreaterThan(200);
        assertThat(bound).isEmpty();
    }

    /** GHSA-cqhh-73qg-8434: event streams sent from Spring's functional routes can be corrupted. */
    @Test
    void thereAreNoFunctionalRoutes() {
        assertThat(context.getBeansOfType(RouterFunction.class)).isEmpty();
    }
}
