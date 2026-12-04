package com.finora.payee;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.User;
import com.finora.people.PayeeJoinReader;
import com.finora.people.PeopleService;
import com.finora.repository.AccountRepository;
import com.finora.repository.PayeeJoinRepository;
import com.finora.repository.UserRepository;
import com.finora.service.ReportService;
import com.finora.transactions.QuickSortService;
import com.finora.transactions.TransactionDto;
import com.finora.transactions.TransactionService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.mockingDetails;

/**
 * How many times a customer's joins are read per request (payee joins design, section 12: a customer
 * with none should pay for at most one small read). Printed for the record, and held to a ceiling so a
 * new reader that loads them in a loop fails here.
 */
class PayeeJoinLookupCountIT extends AbstractIntegrationTest {

    @MockitoSpyBean private PayeeJoinRepository joinRepository;
    @Autowired private PayeeJoinReader reader;
    @Autowired private ReportService reports;
    @Autowired private PeopleService people;
    @Autowired private QuickSortService quickSort;
    @Autowired private TransactionService transactionService;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;

    private long reads() {
        return mockingDetails(joinRepository).getInvocations().stream()
                .filter(i -> i.getMethod().getName().equals("findByUserId")).count();
    }

    @Test
    void readsPerRequestForACustomerWithNoJoins() {
        User u = new User();
        u.setEmail("payee-join-count-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Lookup Count User");
        UUID userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Count Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(1000));
        UUID accountId = accountRepository.save(a).getId();
        LocalDate day = LocalDate.now(com.finora.util.UserZone.DEFAULT).minusDays(2);

        clearInvocations(joinRepository);
        transactionService.create(userId, new TransactionDto.CreateRequest(accountId, "Other", day,
                "UPI/Qzx Count/qzxcount@ybl/REF990", new BigDecimal("50.00"), "EXPENSE", List.of()));
        long create = reads();
        clearInvocations(joinRepository);
        reports.forMonth(userId, YearMonth.from(day).toString());
        long report = reads();
        clearInvocations(joinRepository);
        people.people(userId);
        long peopleList = reads();
        clearInvocations(joinRepository);
        quickSort.batch(userId, 0);
        long sort = reads();

        System.out.printf("PAYEE_JOIN_READS create=%d report=%d people=%d quickSort=%d%n", create, report, peopleList, sort);
        org.assertj.core.api.Assertions.assertThat(List.of(create, report, peopleList, sort)).allSatisfy(n ->
                org.assertj.core.api.Assertions.assertThat(n).isLessThanOrEqualTo(1));
    }
}
