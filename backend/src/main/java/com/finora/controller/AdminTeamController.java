package com.finora.controller;

import com.finora.dto.AdminTeamDtos.AddAdminRequest;
import com.finora.dto.AdminTeamDtos.AdminMemberDto;
import com.finora.dto.ApiResponse;
import com.finora.security.CurrentUser;
import com.finora.service.AdminTeamService;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

/**
 * The admin portal's Admins page: admin-portal accounts, listed apart from customer accounts.
 * Listing needs USER_VIEW, like the Users page. Adding and retiring an admin need a Super Admin
 * signed in to the admin portal: the ROLE_SUPER_ADMIN authority alone is not enough, because a
 * role name can sit on a customer account too, and PORTAL_ADMIN is what says this is an admin
 * account. Thin by design -- the rules live in AdminTeamService.
 */
@RestController
@RequestMapping("/api/v1/admin/admins")
public class AdminTeamController {

    private final AdminTeamService adminTeamService;
    private final CurrentUser currentUser;

    public AdminTeamController(AdminTeamService adminTeamService, CurrentUser currentUser) {
        this.adminTeamService = adminTeamService;
        this.currentUser = currentUser;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('USER_VIEW')")
    public ApiResponse<List<AdminMemberDto>> list() {
        return ApiResponse.ok(adminTeamService.list(currentUser.id()));
    }

    @PostMapping
    @PreAuthorize("hasAuthority('ROLE_SUPER_ADMIN') and hasAuthority('PORTAL_ADMIN')")
    public ApiResponse<AdminMemberDto> add(@Valid @RequestBody AddAdminRequest request) {
        return ApiResponse.ok(adminTeamService.add(currentUser.id(), request), "Admin added");
    }

    @PostMapping("/{id}/retire")
    @PreAuthorize("hasAuthority('ROLE_SUPER_ADMIN') and hasAuthority('PORTAL_ADMIN')")
    public ApiResponse<AdminMemberDto> retire(@PathVariable UUID id) {
        return ApiResponse.ok(adminTeamService.retire(currentUser.id(), id), "Admin account retired");
    }
}
