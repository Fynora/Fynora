package com.finora.transactions;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Deletes, once a day, the category changes that are too old to undo ({@link CategoryUndoStore}).
 *  Undo itself checks the age, so a late or missed run never lets an old change be undone. */
@Component
public class CategoryUndoRetentionSweep {

    private static final Logger log = LoggerFactory.getLogger(CategoryUndoRetentionSweep.class);

    private final CategoryUndoStore undoStore;

    public CategoryUndoRetentionSweep(CategoryUndoStore undoStore) {
        this.undoStore = undoStore;
    }

    @Scheduled(cron = "0 25 3 * * *")
    public void sweep() {
        int deleted = undoStore.deleteExpired();
        if (deleted > 0) {
            log.info("Deleted {} category changes too old to undo", deleted);
        }
    }
}
