package com.finora.sealedpass;

import com.finora.entity.User;
import com.finora.service.FeatureFlagService;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class SealedPassAccessTest {

    private final FeatureFlagService flags = mock(FeatureFlagService.class);

    private static User account(boolean ours) {
        User user = new User();
        ReflectionTestUtils.setField(user, "id", UUID.randomUUID());
        user.setInternalAccount(ours);
        return user;
    }

    private boolean on(String setting, User user) {
        return new SealedPassAccess(flags, setting).onFor(user);
    }

    @Test
    void whileSwitchedOffOnlyANamedAccountOfOursHasIt() {
        User apple = account(true);
        User ourOther = account(true);

        assertThat(on(apple.getId().toString(), apple)).isTrue();
        assertThat(on(apple.getId().toString(), ourOther)).isFalse();
        assertThat(on("", apple)).isFalse();
    }

    @Test
    void aCustomersIdInTheSettingByMistakeGivesThemNothing() {
        User customer = account(false);
        assertThat(on(customer.getId().toString(), customer)).isFalse();
    }

    @Test
    void theSettingTakesSeveralIdsAndAMistypedOneDoesNoHarm() {
        User first = account(true);
        User second = account(true);
        String setting = " " + first.getId().toString().toUpperCase() + " , not-an-id,," + second.getId() + " ";

        assertThat(on(setting, first)).isTrue();
        assertThat(on(setting, second)).isTrue();
        assertThat(on(setting, account(true))).isFalse();
    }

    @Test
    void switchedOnEveryoneHasIt() {
        when(flags.isEnabled(SealedPass.FLAG)).thenReturn(true);
        assertThat(on("", account(false))).isTrue();
    }
}
