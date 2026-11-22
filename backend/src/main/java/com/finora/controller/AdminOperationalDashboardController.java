package com.finora.controller;

import com.finora.dto.AdminDtos;
import com.finora.dto.AdminDtos.ActivationFunnelDto;
import com.finora.dto.AdminDtos.ActivityTrendPointDto;
import com.finora.dto.AdminDtos.OperationalDashboardDto;
import com.finora.dto.ApiResponse;
import com.finora.exception.ApiException;
import org.springframework.http.HttpStatus;
import com.finora.service.AdminOperationalDashboardService;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/** The Operational Dashboard -- "Is Finora healthy?" as one screen. Reuses PLATFORM_STATS_VIEW
 *  (AdminStatsController's existing permission) rather than minting a new one: this is the same
 *  "view platform-wide numbers" capability, just a richer view of it, not a separate concern.
 *  See AdminOperationalDashboardService for what's actually aggregated. */
@RestController
@RequestMapping("/api/v1/admin/dashboard")
@PreAuthorize("hasAuthority('PLATFORM_STATS_VIEW')")
public class AdminOperationalDashboardController {

    private final AdminOperationalDashboardService adminOperationalDashboardService;

    public AdminOperationalDashboardController(AdminOperationalDashboardService adminOperationalDashboardService) {
        this.adminOperationalDashboardService = adminOperationalDashboardService;
    }

    @GetMapping("/overview")
    public ApiResponse<OperationalDashboardDto> overview() {
        return ApiResponse.ok(adminOperationalDashboardService.overview());
    }

    /** D-27 PR3-D. */
    @GetMapping("/activation-funnel")
    public ApiResponse<ActivationFunnelDto> activationFunnel() {
        return ApiResponse.ok(adminOperationalDashboardService.activationFunnel());
    }

    /** Platform Activity chart -- see AdminOperationalDashboardService.activityTrend(int)'s own doc
     *  comment for exactly what window this covers. {@code days} is 7 (the default) or 30; anything
     *  else is a 400, never silently clamped to a range the caller did not ask for. */
    @GetMapping("/activity-trend")
    public ApiResponse<List<ActivityTrendPointDto>> activityTrend(@RequestParam(defaultValue = "7") int days) {
        return ApiResponse.ok(adminOperationalDashboardService.activityTrend(requireRange(days)));
    }

    /** The Growth band: the last {@code days} days against the {@code days} before them -- see
     *  AdminOperationalDashboardService.growth(int). Counts only; no customer is named. */
    @GetMapping("/growth")
    public ApiResponse<AdminDtos.GrowthDto> growth(@RequestParam(defaultValue = "7") int days) {
        return ApiResponse.ok(adminOperationalDashboardService.growth(requireRange(days)));
    }

    /** The home's range switch offers 7 and 30 days; nothing else is a range it can show. */
    static int requireRange(int days) {
        if (days != 7 && days != 30) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "days must be 7 or 30");
        }
        return days;
    }
}
