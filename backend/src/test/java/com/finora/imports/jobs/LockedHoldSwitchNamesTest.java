package com.finora.imports.jobs;

import com.finora.service.HeldStatementService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.PropertySource;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ClassPathResource;

import java.io.IOException;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The locked-hold password switches are turned on by the owner in Railway, by variable name, with
 * no code change. This pins those names: it resolves the REAL application.yml against a controlled
 * environment, and checks that the services read the very keys the yml declares.
 *
 * <p>Loads only the main {@code application.yml}: not the {@code test} profile, and not the machine's
 * own environment variables, which would make the result depend on whoever runs it.
 */
class LockedHoldSwitchNamesTest {

    private static final String ASK_CUSTOMER = "app.locked-hold.ask-customer.enabled";
    private static final String PASSWORD_WAIT = "app.locked-hold.password-wait.enabled";

    private static String resolve(String property, Map<String, Object> environmentVariables) throws IOException {
        StandardEnvironment environment = new StandardEnvironment();
        environment.getPropertySources().remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME);
        environment.getPropertySources().remove(StandardEnvironment.SYSTEM_PROPERTIES_PROPERTY_SOURCE_NAME);
        environment.getPropertySources().addFirst(new MapPropertySource("controlled-env", environmentVariables));
        List<PropertySource<?>> yaml = new YamlPropertySourceLoader()
                .load("application-yml", new ClassPathResource("application.yml"));
        yaml.forEach(source -> environment.getPropertySources().addLast(source));
        return environment.getProperty(property);
    }

    @Test
    @DisplayName("nothing set: both switches are off, so this change alters nothing until a variable is set")
    void bothOffByDefault() throws IOException {
        assertThat(resolve(ASK_CUSTOMER, Map.of())).isEqualTo("false");
        assertThat(resolve(PASSWORD_WAIT, Map.of())).isEqualTo("false");
    }

    @Test
    @DisplayName("APP_LOCKED_HOLD_ASK_CUSTOMER_ENABLED=true turns on asking, and only that")
    void askCustomerVariable() throws IOException {
        Map<String, Object> on = Map.of("APP_LOCKED_HOLD_ASK_CUSTOMER_ENABLED", "true");

        assertThat(resolve(ASK_CUSTOMER, on)).isEqualTo("true");
        assertThat(resolve(PASSWORD_WAIT, on)).isEqualTo("false");
    }

    @Test
    @DisplayName("APP_LOCKED_HOLD_PASSWORD_WAIT_ENABLED=true turns on the 7-day wait, and only that")
    void passwordWaitVariable() throws IOException {
        Map<String, Object> on = Map.of("APP_LOCKED_HOLD_PASSWORD_WAIT_ENABLED", "true");

        assertThat(resolve(PASSWORD_WAIT, on)).isEqualTo("true");
        assertThat(resolve(ASK_CUSTOMER, on)).isEqualTo("false");
    }

    @Test
    @DisplayName("both variables set to true: both switches on, the way they are meant to be turned on")
    void bothTogether() throws IOException {
        Map<String, Object> both = Map.of(
                "APP_LOCKED_HOLD_ASK_CUSTOMER_ENABLED", "true",
                "APP_LOCKED_HOLD_PASSWORD_WAIT_ENABLED", "true");

        assertThat(resolve(ASK_CUSTOMER, both)).isEqualTo("true");
        assertThat(resolve(PASSWORD_WAIT, both)).isEqualTo("true");
    }

    @Test
    @DisplayName("the services read exactly the keys the yml declares")
    void servicesReadTheDeclaredKeys() throws NoSuchFieldException {
        assertThat(HeldStatementService.class.getDeclaredField("askCustomerForPassword")
                .getAnnotation(Value.class).value())
                .isEqualTo("${" + ASK_CUSTOMER + ":false}");
        assertThat(LockedHoldPasswordWaitService.class.getDeclaredField("enabled")
                .getAnnotation(Value.class).value())
                .isEqualTo("${" + PASSWORD_WAIT + ":false}");
    }
}
