package com.finora.people;

import com.finora.notification.domain.NotificationType;
import java.time.LocalDate;

/**
 * People Part 17 PR 2: one reminder a user could be sent today. {@code outboxKey} never holds a person key
 * (a hash, or a part id); {@code personKey} is the page a tap opens and stays in Fynora. {@code day} is the
 * reminder's own day (due date + 1, the day the 60 days ran out, bill date + 30).
 */
public record PeopleReminder(Kind kind, String outboxKey, String personKey, LocalDate day) {

    /** Declaration order is the order on a busy day; the two due kinds share the first rank. */
    public enum Kind {
        DUE_PASSED(NotificationType.PEOPLE_DUE_PASSED, 0),
        REPAY_DUE_PASSED(NotificationType.PEOPLE_REPAY_DUE_PASSED, 0),
        REIMBURSEMENT_WAITING(NotificationType.PEOPLE_REIMBURSEMENT_WAITING, 1),
        OWED_A_WHILE(NotificationType.PEOPLE_OWED_A_WHILE, 2);

        private final NotificationType type;
        private final int rank;

        Kind(NotificationType type, int rank) {
            this.type = type;
            this.rank = rank;
        }

        public NotificationType type() { return type; }

        public int rank() { return rank; }
    }
}
