package com.finora.sealedpass;

import com.finora.observability.jobs.BackgroundJobReport;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.UUID;

/**
 * Uses the claimed passes whose friend has saved a statement but whose reward was missed: the
 * server stopped between the save and the reward, or the reward failed. One transaction per pass.
 */
@Component
public class SealedPassSweep {

    private static final Logger log = LoggerFactory.getLogger(SealedPassSweep.class);

    private final SealedPassRepository passes;
    private final SealedPassRewardService rewards;

    @Value("${app.sealed-pass.sweep.enabled:true}")
    private boolean enabled;

    public SealedPassSweep(SealedPassRepository passes, SealedPassRewardService rewards) {
        this.passes = passes;
        this.rewards = rewards;
    }

    @Scheduled(fixedDelayString = "${app.sealed-pass.sweep.interval-ms:3600000}",
            initialDelayString = "${app.sealed-pass.sweep.initial-delay-ms:240000}")
    public void scheduledSweep() {
        if (!enabled) {
            BackgroundJobReport.switchedOff();
            return;
        }
        int used = sweep();
        if (used > 0) log.info("Sealed pass sweep: {} missed reward(s) given.", used);
    }

    public int sweep() {
        int used = 0;
        for (UUID friendId : passes.friendsWithAMissedReward()) {
            try {
                if (rewards.useIfReady(friendId)) used++;
            } catch (RuntimeException e) {
                BackgroundJobReport.itemFailed(e);
                log.error("Sealed pass reward failed for user {}, will retry next sweep.", friendId, e);
            }
        }
        return used;
    }
}
