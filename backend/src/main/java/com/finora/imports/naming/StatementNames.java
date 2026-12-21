package com.finora.imports.naming;

import com.finora.accounts.AccountDto;
import com.finora.entity.Account;
import com.finora.entity.StatementImport;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.service.BankManagementService;
import com.finora.util.BankRegistry;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * Looks up what {@link StatementName} needs (account, bank) for saved statements. Its own small
 * service, depending only on repositories and {@link BankManagementService}, so statement history,
 * the statement-refresh banner and the downloads can all use it without depending on each other.
 *
 * <p>Accounts are read including soft-deleted ones: a deleted account's statements stay listed for
 * 7 days (StatementImportService.listGroupedByAccount) and keep their name meanwhile.
 */
@Service
public class StatementNames {

    private final AccountRepository accountRepository;
    private final StatementImportRepository statementImportRepository;
    private final BankManagementService bankManagementService;

    public StatementNames(AccountRepository accountRepository, StatementImportRepository statementImportRepository,
                          BankManagementService bankManagementService) {
        this.accountRepository = accountRepository;
        this.statementImportRepository = statementImportRepository;
        this.bankManagementService = bankManagementService;
    }

    /** The name of one saved statement; null only if its account row is gone entirely. */
    @Transactional(readOnly = true)
    public StatementName of(StatementImport si) {
        Account account = accountRepository.findByIdAndUserIdIncludingDeleted(si.getAccountId(), si.getUserId())
                .orElse(null);
        if (account == null) return null;
        return of(account, bankManagementService.resolve(account.getBankId()),
                si.getStatementPeriodStart(), si.getStatementPeriodEnd(), si.getImportedAt(), si.getSourceFormat(),
                si.getSupersededBy() != null);
    }

    /** Names for every saved statement of this user, keyed by statement id, in two queries. A
     *  statement whose account row is gone entirely has no entry; callers fall back to the file name. */
    @Transactional(readOnly = true)
    public Map<UUID, StatementName> forUser(UUID userId) {
        Map<UUID, Account> accountsById = accountRepository.findByUserIdIncludingDeleted(userId).stream()
                .collect(Collectors.toMap(Account::getId, a -> a));
        Map<String, AccountDto.BankDto> banks = new HashMap<>();
        Map<UUID, StatementName> names = new HashMap<>();
        for (StatementImportRepository.StatementMetadata s
                : statementImportRepository.findMetadataByUserIdOrderByImportedAtDesc(userId)) {
            Account account = accountsById.get(s.getAccountId());
            if (account == null) continue;
            AccountDto.BankDto bank = banks.computeIfAbsent(account.getBankId(), bankManagementService::resolve);
            names.put(s.getId(), of(account, bank, s.getStatementPeriodStart(), s.getStatementPeriodEnd(),
                    s.getImportedAt(), s.getSourceFormat(), s.getSupersededBy() != null));
        }
        return names;
    }

    /** For callers that already hold the account and its resolved bank. */
    public static StatementName of(Account account, AccountDto.BankDto bank, LocalDate periodStart,
                                   LocalDate periodEnd, Instant importedAt, String sourceFormat, boolean replaced) {
        String label = bank == null ? null : BankRegistry.statementLabel(bank.id(), bank.shortName());
        return StatementName.of(label, account.getAccountType(), account.getProductType(),
                account.getAccountNumberMasked(), periodStart, periodEnd, importedAt, sourceFormat, replaced);
    }
}
