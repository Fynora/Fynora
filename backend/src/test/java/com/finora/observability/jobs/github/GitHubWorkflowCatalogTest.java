package com.finora.observability.jobs.github;

import com.finora.imports.fix.ClaudeFixProperties;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

class GitHubWorkflowCatalogTest {

    @Test
    void tenWorkflows_uniqueKeys() {
        List<GitHubWorkflow> all = GitHubWorkflowCatalog.all();
        assertThat(all).hasSize(10);
        assertThat(all).extracting(GitHubWorkflow::key).doesNotHaveDuplicates();
        assertThat(all).allSatisfy(w -> {
            assertThat(w.name()).isNotBlank();
            assertThat(w.purpose()).isNotBlank().hasSizeLessThanOrEqualTo(120);
        });
        assertThat(GitHubWorkflowCatalog.find("github:Fynora/finora/e2e-nightly.yml")).isPresent();
        assertThat(GitHubWorkflowCatalog.find("github:Fynora/finora/nope.yml")).isEmpty();
    }

    /**
     * Production has a status row, failure history and email state under each of these keys. A changed
     * key starts an empty row, which reads as OK, so the repositories' rename must not change one.
     */
    @Test
    void theKeysAreTheOnesProductionStoredRunsUnder() {
        assertThat(GitHubWorkflowCatalog.all()).extracting(GitHubWorkflow::key).containsExactly(
                "github:Fynora/finora-statement-traces/traces.yml",
                "github:Fynora/finora-statement-traces/retention.yml",
                "github:Fynora/finora-statement-traces/privacy-scan.yml",
                "github:Fynora/finora-statement-traces/fix.yml",
                "github:Fynora/finora/e2e-nightly.yml",
                "github:Fynora/finora/maestro-nightly.yml",
                "github:Fynora/finora/gitleaks-nightly.yml",
                "github:Fynora/finora/image-scan-nightly.yml",
                "github:Fynora/finora/codeql.yml",
                "github:Fynora/finora/github-traffic-metrics.yml");
    }

    /**
     * GitHub answers a repository's old name with a redirect, which the clients refuse. The names must
     * also be the fix job's settings: GitHubRunsClient picks the private token by comparing the two.
     */
    @Test
    void theRepositoriesAreReadUnderTheirCurrentNames() {
        ClaudeFixProperties settings = new ClaudeFixProperties();
        assertThat(settings.getPrivateRepo()).isEqualTo("Fynora/Fynora-statement-traces");
        assertThat(settings.getPublicRepo()).isEqualTo("Fynora/Fynora");
        assertThat(GitHubWorkflowCatalog.all()).allSatisfy(w -> assertThat(w.repo()).isEqualTo(
                w.key().contains("statement-traces") ? settings.getPrivateRepo() : settings.getPublicRepo()));
    }

    /** A renamed public workflow would otherwise go silently unread. The private repo's files are
     *  not in this checkout; see the catalogue's comment. */
    @Test
    void everyPublicRepoFileExists() {
        int checked = 0;
        for (GitHubWorkflow w : GitHubWorkflowCatalog.all()) {
            if (!w.repo().equals(GitHubWorkflowCatalog.PUBLIC)) continue;
            checked++;
            assertThat(Files.exists(Path.of("..", ".github", "workflows", w.file())))
                    .as(w.file() + " exists under .github/workflows").isTrue();
        }
        assertThat(checked).isEqualTo(6);
    }

    @Test
    void onlyTrafficMetricsIsOff() {
        assertThat(GitHubWorkflowCatalog.all()).filteredOn(w -> w.offReason() != null)
                .extracting(GitHubWorkflow::file).containsExactly("github-traffic-metrics.yml");
    }

    @Test
    void fixYmlListsItsTwoOutcomeSteps() {
        GitHubWorkflow fix = GitHubWorkflowCatalog.find("github:Fynora/finora-statement-traces/fix.yml").orElseThrow();
        assertThat(fix.outcomeSteps()).isEqualTo(Set.of(
                "Read the copy again, and run every test", "The guard refused the public PR"));
        assertThat(fix.cronUtc()).isNull();
    }

    @Test
    void cronsAreTheWorkflowFilesOwn() {
        assertThat(GitHubWorkflowCatalog.find("github:Fynora/finora-statement-traces/traces.yml").orElseThrow().cronUtc())
                .isEqualTo("30 4 * * *");
        assertThat(GitHubWorkflowCatalog.find("github:Fynora/finora/codeql.yml").orElseThrow().cronUtc())
                .isEqualTo("0 4 * * 1");
    }
}
