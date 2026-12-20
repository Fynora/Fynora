package com.finora.activation;

import com.finora.repository.UserRepository;
import org.springframework.stereotype.Service;

import java.util.UUID;

/** Files one import-funnel moment under today's reporting-zone date (Gate 2a spec §3). */
@Service
public class ImportFunnelService {

    private final ImportFunnelDayRepository repository;
    private final ReportingDay reportingDay;
    private final UserRepository userRepository;

    public ImportFunnelService(ImportFunnelDayRepository repository, ReportingDay reportingDay,
                               UserRepository userRepository) {
        this.repository = repository;
        this.reportingDay = reportingDay;
        this.userRepository = userRepository;
    }

    /**
     * Opening import is not recorded while first-login setup is unfinished. The app itself is closed
     * until then, and the only thing that shows the import screen is the setup tour: the phone app's
     * tour switches to the Import tab, which reports a visit nobody chose to make. Decided here, not
     * in the apps, so it holds for versions already installed. A chosen file or an opened review is
     * always the person's own act, so both are always recorded.
     */
    public void record(UUID userId, FunnelEvent event) {
        if (event == FunnelEvent.IMPORT_SCREEN_OPENED
                && !userRepository.existsByIdAndOnboardingCompletedAtIsNotNull(userId)) {
            return;
        }
        repository.record(userId, event.name(), reportingDay.today());
    }
}
