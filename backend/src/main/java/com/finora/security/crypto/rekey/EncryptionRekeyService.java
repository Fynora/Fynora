package com.finora.security.crypto.rekey;

import com.finora.observability.jobs.BackgroundJobReport;
import com.finora.security.crypto.KeyProvider;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * Moves everything encrypted under an old key onto the active one, a batch at a time.
 *
 * <p>Off unless {@code app.encryption.rekey.enabled} is true. It is switched on for the length of a
 * rotation and off again afterwards; see docs/operations/runbooks/encryption-key-rotation.md for
 * the whole procedure, including the one step this class cannot do, which is removing the old key
 * from configuration.
 *
 * <p>Every run logs what is left under each key id. That line is how an operator knows the old key
 * can go: its id no longer appears.
 */
@Service
public class EncryptionRekeyService {

    private static final Logger log = LoggerFactory.getLogger(EncryptionRekeyService.class);

    private final List<RekeyTarget> targets;
    private final KeyProvider keys;

    @Value("${app.encryption.rekey.enabled:false}")
    private boolean enabled;

    /** Per target, per run. Small on purpose: stored files are read into memory one at a time, and
     *  nothing about a rotation is urgent enough to compete with customer requests for it. */
    @Value("${app.encryption.rekey.batch-size:25}")
    private int batchSize;

    public EncryptionRekeyService(List<RekeyTarget> targets, KeyProvider keys) {
        this.targets = targets;
        this.keys = keys;
    }

    @Scheduled(fixedDelayString = "${app.encryption.rekey.interval-ms:60000}",
            initialDelayString = "${app.encryption.rekey.initial-delay-ms:120000}")
    public void scheduledRekey() {
        if (!enabled) {
            BackgroundJobReport.switchedOff();
            return;
        }
        RekeyTarget.Outcome outcome = runOnce();
        BackgroundJobReport.handled(outcome.rekeyed());
        Map<String, Map<String, Long>> left = remainingUnderOtherKeys();
        if (left.isEmpty()) {
            log.info("Encryption re-key: {} value(s) moved this run. Nothing is left under any key but '{}'.",
                    outcome.rekeyed(), keys.activeKeyId());
        } else {
            log.info("Encryption re-key: {} value(s) moved this run, {} failed. Still not under '{}': {}",
                    outcome.rekeyed(), outcome.failed(), keys.activeKeyId(), left);
        }
    }

    /** One batch for every target. A target that throws outright is logged and the rest still run. */
    public RekeyTarget.Outcome runOnce() {
        RekeyTarget.Outcome total = RekeyTarget.Outcome.NOTHING;
        for (RekeyTarget target : targets) {
            try {
                RekeyTarget.Outcome outcome = target.rekeyBatch(batchSize);
                for (int i = 0; i < outcome.failed(); i++) {
                    BackgroundJobReport.itemFailed(new IllegalStateException("re-key failed in " + target.name()));
                }
                total = total.plus(outcome);
            } catch (RuntimeException e) {
                BackgroundJobReport.itemFailed(e);
                log.error("Encryption re-key of {} stopped: {}", target.name(), e.getClass().getSimpleName());
                total = total.plus(new RekeyTarget.Outcome(0, 1));
            }
        }
        return total;
    }

    /**
     * What each target still holds that is not under the active key: target name to key id to
     * count. Empty when the rotation is complete. Values with no key at all are included, and so
     * are old copies of stored files that have not been deleted yet.
     */
    public Map<String, Map<String, Long>> remainingUnderOtherKeys() {
        String active = keys.activeKeyId();
        Map<String, Map<String, Long>> left = new LinkedHashMap<>();
        for (RekeyTarget target : targets) {
            Map<String, Long> others = new TreeMap<>(target.countByKeyId());
            others.remove(active);
            others.values().removeIf(n -> n == 0);
            if (!others.isEmpty()) left.put(target.name(), others);
        }
        return left;
    }
}
