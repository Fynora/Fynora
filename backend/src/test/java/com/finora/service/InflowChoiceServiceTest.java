package com.finora.service;

import com.finora.entity.InflowKind;
import com.finora.entity.SenderInflowRule;
import com.finora.entity.Transaction;
import com.finora.people.PeopleLedger;
import com.finora.people.PeopleLedgerService;
import com.finora.repository.InflowKindRepository;
import com.finora.repository.SenderInflowRuleRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** Which credits the user has already explained, so no refund link is made over their answer. */
class InflowChoiceServiceTest {

    private final UUID userId = UUID.randomUUID();
    private final InflowKindRepository kinds = mock(InflowKindRepository.class);
    private final SenderInflowRuleRepository rules = mock(SenderInflowRuleRepository.class);
    private final PeopleLedgerService people = mock(PeopleLedgerService.class);
    private final InflowKind income = new InflowKind();

    @BeforeEach
    void aUserWithOneKind() {
        ReflectionTestUtils.setField(income, "id", UUID.randomUUID());
        when(kinds.findByUserId(userId)).thenReturn(List.of(income));
        when(people.forUser(userId)).thenReturn(PeopleLedger.EMPTY);
    }

    private static Transaction credit(String key) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setTxnType(Transaction.Type.INCOME);
        t.setCounterpartyKey(key);
        return t;
    }

    private boolean explained(Transaction t) {
        return new InflowChoiceService(kinds, rules, people).explainedByUser(userId).test(t);
    }

    @Test
    void anAnswerOnTheRow_explainsIt() {
        Transaction answered = credit("vpa:trainapp");
        answered.setInflowKindId(income.getId());

        assertThat(explained(answered)).isTrue();
        assertThat(explained(credit("vpa:trainapp"))).isFalse();
    }

    @Test
    void anAnswerForTheSender_explainsTheirPayments_butNotAGateways() {
        SenderInflowRule shop = rule("vpa:trainapp");
        SenderInflowRule gateway = rule("vpa:pg.razorpay");
        when(rules.findByUserId(userId)).thenReturn(List.of(shop, gateway));

        assertThat(explained(credit("vpa:trainapp"))).isTrue();
        assertThat(explained(credit("vpa:othershop"))).isFalse();
        assertThat(explained(credit("vpa:pg.razorpay"))).isFalse();
    }

    private SenderInflowRule rule(String key) {
        SenderInflowRule r = new SenderInflowRule();
        r.setCounterpartyKey(key);
        r.setInflowKindId(income.getId());
        return r;
    }

    @Test
    void aShareRepaymentOrLoanInThePeopleLedger_explainsIt() {
        Transaction share = credit("vpa:asha");
        PeopleLedger ledger = mock(PeopleLedger.class);
        when(ledger.creditDecision(share)).thenReturn(mock(FlowClassifier.FlowDecision.class));
        when(people.forUser(userId)).thenReturn(ledger);

        assertThat(explained(share)).isTrue();
        assertThat(explained(credit("vpa:asha"))).isFalse();
    }
}
