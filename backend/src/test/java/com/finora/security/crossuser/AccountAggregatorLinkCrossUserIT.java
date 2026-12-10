package com.finora.security.crossuser;

import com.finora.entity.Account;
import com.finora.entity.Subscription;
import com.finora.entity.User;
import com.finora.integrations.setu.AccountAggregatorLink;
import com.finora.integrations.setu.AccountAggregatorLinkRepository;
import com.finora.integrations.setu.AccountAggregatorLinkStatus;
import com.finora.integrations.setu.FiType;
import com.finora.repository.AccountRepository;
import com.finora.repository.PlanRepository;
import com.finora.repository.SubscriptionRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * FYN-16: {@code AccountAggregatorLinkController}, {@code /api/v1/integrations/setu/links/{linkId}}:
 * a bank connection through the Account Aggregator network. Not live in production (Setu is not
 * configured there), but the endpoints are mapped, so they are covered before it goes live.
 *
 * <p>Both customers are on the Premium plan, the one that carries Account Aggregator sync. Without
 * it, the confirm endpoints answer 403 for the plan, before they look at whose account is named, and
 * the body-id test below would pass for the wrong reason.
 */
class AccountAggregatorLinkCrossUserIT extends CrossUserRefusalSupport {

    @Autowired private AccountAggregatorLinkRepository links;
    @Autowired private AccountRepository accounts;
    @Autowired private PlanRepository plans;
    @Autowired private SubscriptionRepository subscriptions;

    private final String ownersAccountName = "Owner AA account " + UUID.randomUUID();
    private Account ownersAccount;

    @BeforeEach
    void putBothOnPremium() {
        premium(owner);
        premium(intruder);
        ownersAccount = account(owner.getId(), ownersAccountName);
    }

    private void premium(User user) {
        Subscription subscription = new Subscription();
        subscription.setUserId(user.getId());
        subscription.setPlanId(plans.findByCode("PREMIUM").orElseThrow().getId());
        subscription.setStatus(Subscription.STATUS_ACTIVE);
        subscription.setStartDate(LocalDate.now());
        subscriptions.save(subscription);
    }

    private Account account(UUID userId, String name) {
        Account account = new Account();
        account.setUserId(userId);
        account.setName(name);
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.ZERO);
        return accounts.save(account);
    }

    private AccountAggregatorLink link(UUID userId, AccountAggregatorLinkStatus status) {
        AccountAggregatorLink link = new AccountAggregatorLink();
        link.setUserId(userId);
        link.setFiType(FiType.DEPOSIT);
        link.setStatus(status);
        link.setConsentHandleId("cross-user-consent-" + UUID.randomUUID());
        link.setLinkIdempotencyKey("cross-user-" + UUID.randomUUID());
        return links.save(link);
    }

    private String path(AccountAggregatorLink link, String action) {
        return "/api/v1/integrations/setu/links/" + link.getId() + "/" + action;
    }

    @Test
    void anotherCustomerCannotDisconnectTheLink() {
        AccountAggregatorLink ownersLink = link(owner.getId(), AccountAggregatorLinkStatus.ACTIVE);

        assertRefused(call(intruder, HttpMethod.POST, path(ownersLink, "disconnect")));

        assertThat(links.findById(ownersLink.getId()).orElseThrow().getStatus()).isEqualTo(AccountAggregatorLinkStatus.ACTIVE);
        assertReached(call(owner, HttpMethod.POST, path(ownersLink, "disconnect")));
    }

    @Test
    void anotherCustomerCannotConfirmTheLinkAgainstAnExistingAccount() {
        AccountAggregatorLink ownersLink = link(owner.getId(), AccountAggregatorLinkStatus.PENDING_ACCOUNT_CONFIRMATION);
        Account intrudersAccount = account(intruder.getId(), "Intruder account");

        assertRefused(call(intruder, HttpMethod.POST, path(ownersLink, "confirm-existing-account"),
                Map.of("accountId", intrudersAccount.getId())));

        assertThat(links.findById(ownersLink.getId()).orElseThrow().getStatus())
                .isEqualTo(AccountAggregatorLinkStatus.PENDING_ACCOUNT_CONFIRMATION);
        assertReached(call(owner, HttpMethod.POST, path(ownersLink, "confirm-existing-account"),
                Map.of("accountId", ownersAccount.getId())));
    }

    @Test
    void anotherCustomerCannotConfirmTheLinkAsANewAccount() {
        AccountAggregatorLink ownersLink = link(owner.getId(), AccountAggregatorLinkStatus.PENDING_ACCOUNT_CONFIRMATION);

        assertRefused(call(intruder, HttpMethod.POST, path(ownersLink, "confirm-new-account")));

        assertThat(links.findById(ownersLink.getId()).orElseThrow().getStatus())
                .isEqualTo(AccountAggregatorLinkStatus.PENDING_ACCOUNT_CONFIRMATION);
        assertReached(call(owner, HttpMethod.POST, path(ownersLink, "confirm-new-account")));
    }

    /** The second id, in the body: the intruder confirms their own pending link onto the owner's account. */
    @Test
    void anotherCustomersAccountCannotBeAttachedToALink() {
        AccountAggregatorLink intrudersLink = link(intruder.getId(), AccountAggregatorLinkStatus.PENDING_ACCOUNT_CONFIRMATION);

        assertRefused(call(intruder, HttpMethod.POST, path(intrudersLink, "confirm-existing-account"),
                Map.of("accountId", ownersAccount.getId())), ownersAccountName);

        assertThat(links.findById(intrudersLink.getId()).orElseThrow().getAccountId()).isNull();
        Account intrudersOwn = account(intruder.getId(), "Intruder own");
        assertReached(call(intruder, HttpMethod.POST, path(intrudersLink, "confirm-existing-account"),
                Map.of("accountId", intrudersOwn.getId())));
    }
}
