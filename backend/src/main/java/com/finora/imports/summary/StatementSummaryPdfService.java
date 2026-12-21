package com.finora.imports.summary;

import com.finora.accounts.AccountDto;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.FeatureEntitlement;
import com.finora.entity.StatementImport;
import com.finora.entity.Transaction;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.imports.naming.StatementName;
import com.finora.imports.naming.StatementNames;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRepository;
import com.finora.security.OwnershipGuard;
import com.finora.service.BankManagementService;
import com.finora.service.EntitlementService;
import com.finora.service.ReportService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * The Fynora summary PDF of one saved statement (Plus). Checks run in this order, each before any
 * work the next would need: the statement is the caller's (OwnershipGuard: 404 when there is no such
 * statement, 403 when it is someone else's, same as every other statement route), the caller has {@link FeatureEntitlement#STATEMENT_SUMMARY_PDF} (403
 * ENTITLEMENT_001, which the apps turn into the upgrade screen), and the statement is not larger
 * than {@link #MAX_ROWS} (422). Only then are its rows read and the PDF built.
 */
@Service
public class StatementSummaryPdfService {

    private static final Logger log = LoggerFactory.getLogger(StatementSummaryPdfService.class);
    private static final ZoneId INDIA = ZoneId.of("Asia/Kolkata");

    /** Above this the summary is refused; the original file stays available. */
    static final int MAX_ROWS = 20_000;

    public record SummaryFile(String fileName, byte[] content) {}

    private final StatementImportRepository statementImportRepository;
    private final TransactionRepository transactionRepository;
    private final CategoryRepository categoryRepository;
    private final AccountRepository accountRepository;
    private final BankManagementService bankManagementService;
    private final EntitlementService entitlementService;
    private final ReportService reportService;
    private final StatementSummaryPdf pdf;
    private final Clock clock;

    @org.springframework.beans.factory.annotation.Autowired
    public StatementSummaryPdfService(StatementImportRepository statementImportRepository,
                                      TransactionRepository transactionRepository,
                                      CategoryRepository categoryRepository,
                                      AccountRepository accountRepository,
                                      BankManagementService bankManagementService,
                                      EntitlementService entitlementService,
                                      ReportService reportService) {
        this(statementImportRepository, transactionRepository, categoryRepository, accountRepository,
                bankManagementService, entitlementService, reportService,
                new StatementSummaryPdf(resource("fonts/Inter-Regular.ttf", true), resource("fonts/Inter-Bold.ttf", true),
                        resource("fonts/Manrope-ExtraBold.ttf", true), resource("branding/fynora-mark.png", false)),
                Clock.systemUTC());
    }

    StatementSummaryPdfService(StatementImportRepository statementImportRepository,
                               TransactionRepository transactionRepository,
                               CategoryRepository categoryRepository,
                               AccountRepository accountRepository,
                               BankManagementService bankManagementService,
                               EntitlementService entitlementService,
                               ReportService reportService,
                               StatementSummaryPdf pdf,
                               Clock clock) {
        this.statementImportRepository = statementImportRepository;
        this.transactionRepository = transactionRepository;
        this.categoryRepository = categoryRepository;
        this.accountRepository = accountRepository;
        this.bankManagementService = bankManagementService;
        this.entitlementService = entitlementService;
        this.reportService = reportService;
        this.pdf = pdf;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public SummaryFile build(UUID userId, UUID statementImportId) {
        StatementImport si = OwnershipGuard.requireOwned(statementImportRepository.findById(statementImportId),
                StatementImport::getUserId, userId, "Statement import");
        if (!entitlementService.hasEntitlement(userId, FeatureEntitlement.STATEMENT_SUMMARY_PDF)) {
            throw new ApiException(ErrorCode.ENTITLEMENT_REQUIRED);
        }
        if (transactionRepository.countByStatementImportId(statementImportId) > MAX_ROWS) {
            throw new ApiException(ErrorCode.STATEMENT_SUMMARY_TOO_LARGE);
        }

        List<Transaction> txns = transactionRepository.findByStatementImportId(statementImportId).stream()
                .sorted(STATEMENT_ORDER).toList();
        Map<UUID, String> categoryNames = categoryRepository.findByUserId(userId).stream()
                .collect(Collectors.toMap(Category::getId, Category::getName));
        Account account = accountRepository.findByIdAndUserIdIncludingDeleted(si.getAccountId(), userId).orElse(null);
        boolean replaced = si.getSupersededBy() != null;
        AccountDto.BankDto bank = account == null ? null : bankManagementService.resolve(account.getBankId());
        StatementName name = account == null ? null
                : StatementNames.of(account, bank, si.getStatementPeriodStart(), si.getStatementPeriodEnd(),
                        si.getImportedAt(), si.getSourceFormat(), replaced);

        List<StatementSummaryPdf.Row> rows = txns.stream()
                .map(t -> new StatementSummaryPdf.Row(t.getTxnDate(), t.getDescription(), t.getMerchant(),
                        t.getCategoryId() == null ? null : categoryNames.get(t.getCategoryId()),
                        t.getAmount(), t.getTxnType() == Transaction.Type.INCOME))
                .toList();
        List<StatementSummaryPdf.CategoryLine> categories = reportService.categorySpendOf(userId, txns).stream()
                .map(c -> new StatementSummaryPdf.CategoryLine(c.category(), c.amount()))
                .toList();

        String bankName = bank == null || com.finora.util.BankRegistry.UNKNOWN_ID.equals(bank.id())
                ? null : bank.officialName();
        StatementSummaryPdf.Content content = new StatementSummaryPdf.Content(
                name == null ? "Statement" : name.title(),
                name == null ? "" : name.subtitle(),
                account == null ? null : account.getName(),
                bankName,
                si.getStatementPeriodStart(), si.getStatementPeriodEnd(),
                account != null && account.getAccountType() == Account.Type.CREDIT_CARD,
                si.getOpeningBalance(), si.getClosingBalance(),
                si.getTotalAmountDue(), si.getPaymentDueDate(),
                rows, categories, LocalDate.now(clock.withZone(INDIA)),
                planBadge(entitlementService.planCodeFor(userId)), replaced);

        long started = System.nanoTime();
        byte[] bytes = pdf.render(content);
        log.info("Statement summary PDF built: rows={} bytes={} ms={}", rows.size(), bytes.length,
                (System.nanoTime() - started) / 1_000_000);
        String fileName = name == null ? "Fynora_Statement_Summary.pdf" : name.summaryFileName();
        return new SummaryFile(fileName, bytes);
    }

    /** The order the statement printed them: confirm order, then date, then id for a stable tie. */
    static final Comparator<Transaction> STATEMENT_ORDER = Comparator
            .comparing((Function<Transaction, Integer>) Transaction::getRowOrdinal, Comparator.nullsLast(Comparator.naturalOrder()))
            .thenComparing(Transaction::getTxnDate, Comparator.nullsLast(Comparator.naturalOrder()))
            .thenComparing(Transaction::getId, Comparator.nullsLast(Comparator.naturalOrder()));

    /** Fonts are required (the ₹ sign and the app's own typeface); the logo is optional. */
    private static byte[] resource(String path, boolean required) {
        try (InputStream in = new ClassPathResource(path).getInputStream()) {
            return in.readAllBytes();
        } catch (IOException e) {
            if (required) throw new UncheckedIOException("Missing bundled resource " + path, e);
            log.warn("Could not load {} -- statement summaries will render without it.", path, e);
            return null;
        }
    }

    /**
     * The badge on the summary's first page: the paid plan by its own name, so a Premium member is
     * not told "Plus". Any other code (a plan added later, or none) prints no badge rather than a
     * wrong one.
     */
    static String planBadge(String planCode) {
        if ("PLUS".equals(planCode)) return "PLUS";
        if ("PREMIUM".equals(planCode)) return "PREMIUM";
        return null;
    }
}
