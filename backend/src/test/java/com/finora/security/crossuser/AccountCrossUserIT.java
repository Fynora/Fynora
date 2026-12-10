package com.finora.security.crossuser;

import com.finora.entity.Account;
import com.finora.repository.AccountRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;

import java.math.BigDecimal;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** FYN-16: {@code AccountController} and {@code AccountCoverageController}, both under {@code /api/v1/accounts/{id}}. */
class AccountCrossUserIT extends CrossUserRefusalSupport {

    @Autowired private AccountRepository accounts;

    private Account ownersAccount;
    private final String ownersName = "Owner savings " + UUID.randomUUID();

    @BeforeEach
    void storeTheOwnersAccount() {
        Account account = new Account();
        account.setUserId(owner.getId());
        account.setName(ownersName);
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(new BigDecimal("1234.00"));
        ownersAccount = accounts.save(account);
    }

    @Test
    void anotherCustomerCannotRenameTheAccount() {
        Map<String, Object> rename = Map.of("name", "Taken over", "accountType", "SAVINGS");

        assertRefused(call(intruder, HttpMethod.PUT, "/api/v1/accounts/" + ownersAccount.getId(), rename), ownersName);

        assertThat(accounts.findById(ownersAccount.getId()).orElseThrow().getName()).isEqualTo(ownersName);
        assertReached(call(owner, HttpMethod.PUT, "/api/v1/accounts/" + ownersAccount.getId(), rename));
        assertThat(accounts.findById(ownersAccount.getId()).orElseThrow().getName()).isEqualTo("Taken over");
    }

    @Test
    void anotherCustomerCannotDeleteTheAccount() {
        assertRefused(call(intruder, HttpMethod.DELETE, "/api/v1/accounts/" + ownersAccount.getId()), ownersName);

        assertThat(accounts.findById(ownersAccount.getId())).isPresent();
        assertReached(call(owner, HttpMethod.DELETE, "/api/v1/accounts/" + ownersAccount.getId()));
    }

    @Test
    void anotherCustomerCannotReadTheAccountsCoverage() {
        assertRefused(call(intruder, HttpMethod.GET, "/api/v1/accounts/" + ownersAccount.getId() + "/coverage"), ownersName);

        assertReached(call(owner, HttpMethod.GET, "/api/v1/accounts/" + ownersAccount.getId() + "/coverage"));
    }
}
