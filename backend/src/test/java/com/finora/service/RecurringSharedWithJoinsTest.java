package com.finora.service;

import com.finora.entity.PayeeJoin;
import com.finora.entity.ShareLink;
import com.finora.entity.Transaction;
import com.finora.people.PeopleLedger;
import com.finora.util.PayeeJoins;
import com.finora.util.UserZone;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Payee joins design, section 6: one person under two spellings shares a repeating bill once. */
class RecurringSharedWithJoinsTest {

    private static final UUID USER = UUID.randomUUID();
    private final Map<UUID, Transaction> rows = new HashMap<>();

    private Transaction row(Transaction.Type type, int amount, LocalDate date, String key) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setUserId(USER);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(date);
        t.setCounterpartyKey(key);
        rows.put(t.getId(), t);
        return t;
    }

    @Test
    void oneFlatmateUnderTwoSpellingsIsOnePerson() {
        Transaction sept = row(Transaction.Type.EXPENSE, 3000, LocalDate.of(2026, 9, 1), "vpa:owner.b");
        Transaction oct = row(Transaction.Type.EXPENSE, 3000, LocalDate.of(2026, 10, 1), "vpa:owner.b");
        Transaction a = row(Transaction.Type.INCOME, 1000, LocalDate.of(2026, 9, 2), "vpa:flatmate.a");
        Transaction b = row(Transaction.Type.INCOME, 1000, LocalDate.of(2026, 10, 2), "name:flatmate a");
        List<ShareLink> links = List.of(new ShareLink(USER, a.getId(), sept.getId(), new BigDecimal("1000")),
                new ShareLink(USER, b.getId(), oct.getId(), new BigDecimal("1000")));

        PeopleLedger apart = PeopleLedger.build(rows.values(), links, List.of(), List.of(), Set.of());
        PeopleLedger joined = PeopleLedger.build(rows.values(), links, List.of(), List.of(), Set.of(), UserZone.DEFAULT,
                PayeeJoins.of(List.of(new PayeeJoin(USER, "name:flatmate a", "vpa:flatmate.a", null))));

        assertThat(RecurringService.sharedWith(List.of(sept, oct), apart, rows)).isEqualTo(2);
        assertThat(RecurringService.sharedWith(List.of(sept, oct), joined, rows)).isEqualTo(1);
    }
}
