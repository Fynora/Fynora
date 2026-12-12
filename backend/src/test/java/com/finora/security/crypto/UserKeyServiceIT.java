package com.finora.security.crypto;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.repository.UserRepository;
import com.finora.security.crypto.rekey.ColumnRekeyTarget;
import com.finora.security.crypto.rekey.ColumnRekeyTarget.Kind;
import com.finora.security.crypto.rekey.RekeyTarget;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * FYN-05 phase 2a against a real Postgres: customer data keys are created once, survive the
 * caller's rollback, stay the same across servers, vanish with the customer, and move to a new
 * master key without changing what they decrypt.
 */
class UserKeyServiceIT extends AbstractIntegrationTest {

    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private UserRepository userRepository;
    @Autowired private EncryptionService encryption;
    @Autowired private UserKeyService userKeys;
    @Autowired private RowEncryptor rowEncryptor;
    @Autowired private List<ColumnRekeyTarget> registeredColumnTargets;

    private final List<UUID> createdUsers = new ArrayList<>();

    @AfterEach
    void cleanUp() {
        // Keys go with their customer (ON DELETE CASCADE); a key left wrapped under a test-only
        // master would be a value "under a retired key" to every later re-key test.
        for (UUID userId : createdUsers) {
            jdbc.update("DELETE FROM users WHERE id = ?", userId);
        }
    }

    @Test
    void theFirstUseCreatesVersionOne_andEveryLaterUseGetsTheSameKey() {
        UUID user = newUser();

        UserKeyService.VersionedKey first = userKeys.activeKey(user, UserKeyPurpose.ROW);
        UserKeyService.VersionedKey again = userKeys.activeKey(user, UserKeyPurpose.ROW);
        // A second server: nothing cached, reads the table.
        UserKeyService.VersionedKey elsewhere = freshService(encryption).activeKey(user, UserKeyPurpose.ROW);

        assertThat(first.version()).isEqualTo(1);
        assertThat(again.key().getEncoded()).isEqualTo(first.key().getEncoded());
        assertThat(elsewhere.version()).isEqualTo(1);
        assertThat(elsewhere.key().getEncoded()).isEqualTo(first.key().getEncoded());
        assertThat(first.key().getEncoded()).hasSize(32);
        assertThat(rowCount(user)).isEqualTo(1);
    }

    @Test
    void twoCustomersGetDifferentKeys() {
        byte[] a = userKeys.activeKey(newUser(), UserKeyPurpose.ROW).key().getEncoded();
        byte[] b = userKeys.activeKey(newUser(), UserKeyPurpose.ROW).key().getEncoded();
        assertThat(a).isNotEqualTo(b);
    }

    @Test
    void theStoredRowHoldsTheKeyWrappedUnderTheActiveMaster_notTheKeyItself() {
        UUID user = newUser();
        byte[] key = userKeys.activeKey(user, UserKeyPurpose.ROW).key().getEncoded();

        Map<String, Object> row = jdbc.queryForMap(
                "SELECT wrapped_key, encryption_key_id, purpose FROM user_data_keys WHERE user_id = ?", user);
        byte[] wrapped = (byte[]) row.get("wrapped_key");

        assertThat(row.get("purpose")).isEqualTo("ROW");
        assertThat(row.get("encryption_key_id")).isEqualTo(activeMasterKeyId());
        assertThat(indexOf(wrapped, key)).isEqualTo(-1);
        assertThat(encryption.decryptBytes(new EncryptedBytes((String) row.get("encryption_key_id"), wrapped)))
                .isEqualTo(key);
    }

    @Test
    void manyServersCreatingTheFirstKeyAtOnce_endWithOneRowAndOneKey() throws Exception {
        UUID user = newUser();
        int servers = 8;
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(servers);
        try {
            List<Future<byte[]>> results = new ArrayList<>();
            for (int i = 0; i < servers; i++) {
                UserKeyService server = freshService(encryption);
                Callable<byte[]> call = () -> {
                    start.await();
                    return server.activeKey(user, UserKeyPurpose.ROW).key().getEncoded();
                };
                results.add(pool.submit(call));
            }
            start.countDown();
            byte[] winner = results.get(0).get(30, TimeUnit.SECONDS);
            for (Future<byte[]> result : results) {
                assertThat(result.get(30, TimeUnit.SECONDS)).isEqualTo(winner);
            }
        } finally {
            pool.shutdownNow();
        }
        assertThat(rowCount(user)).isEqualTo(1);
    }

    @Test
    void aKeyCreatedInsideACallerTransactionThatRollsBack_isStillThere() {
        UUID user = newUser();
        UserKeyService server = freshService(encryption);

        byte[] key = tx.execute(status -> {
            byte[] k = server.activeKey(user, UserKeyPurpose.ROW).key().getEncoded();
            status.setRollbackOnly();
            return k;
        });

        assertThat(rowCount(user)).isEqualTo(1);
        assertThat(freshService(encryption).activeKey(user, UserKeyPurpose.ROW).key().getEncoded()).isEqualTo(key);
    }

    @Test
    void aCustomerThatDoesNotExist_getsNoKey() {
        assertThatThrownBy(() -> userKeys.activeKey(UUID.randomUUID(), UserKeyPurpose.ROW))
                .isInstanceOf(EncryptionException.class)
                .hasMessageContaining("not committed");
    }

    @Test
    @Timeout(30)
    void aCustomerCreatedInTheCallersOpenTransaction_failsClearly_ratherThanHanging() {
        assertThatThrownBy(() -> tx.executeWithoutResult(status -> {
            User user = new User();
            user.setEmail("userkeys-open-" + UUID.randomUUID() + "@example.com");
            user.setPasswordHash("irrelevant-for-this-test");
            user.setFullName("User Keys Test");
            UUID id = userRepository.saveAndFlush(user).getId();
            freshService(encryption).activeKey(id, UserKeyPurpose.ROW);
        }))
                .isInstanceOf(EncryptionException.class)
                .hasMessageContaining("not committed");
    }

    @Test
    void deletingTheCustomerDeletesTheirKeys_andTheirValuesCanNoLongerBeRead() {
        UUID user = newUser();
        String stored = rowEncryptor.encrypt(user, "transactions.description:1", "paid the plumber");

        jdbc.update("DELETE FROM users WHERE id = ?", user);
        userKeys.forget(user);

        assertThat(rowCount(user)).isZero();
        assertThatThrownBy(() -> rowEncryptor.decrypt(user, "transactions.description:1", stored))
                .isInstanceOf(EncryptionException.class)
                .hasMessageContaining("no ROW data key version 1");
        assertThatThrownBy(() -> freshService(encryption).keyByVersion(user, UserKeyPurpose.ROW, 1))
                .isInstanceOf(EncryptionException.class);
    }

    @Test
    void aVersionTheCustomerDoesNotHave_isNotCreatedOnRead() {
        UUID user = newUser();
        userKeys.activeKey(user, UserKeyPurpose.ROW);

        assertThatThrownBy(() -> userKeys.keyByVersion(user, UserKeyPurpose.ROW, 2))
                .isInstanceOf(EncryptionException.class);
        assertThat(rowCount(user)).isEqualTo(1);
    }

    @Test
    void storedValuesHoldNoPlaintext_andReadBackThroughTheTable() {
        UUID user = newUser();
        String narration = "UPI/ravi kumar/₹ 1,250 dinner — शुक्रिया";

        String stored = rowEncryptor.encrypt(user, "transactions.description:42", narration);

        assertThat(stored).startsWith("r1:1:").doesNotContain("ravi").doesNotContain("dinner");
        assertThat(new RowEncryptor(freshService(encryption)).decrypt(user, "transactions.description:42", stored))
                .isEqualTo(narration);
    }

    @Test
    void aMasterRotationRewrapsTheKey_andValuesWrittenBeforeItStillRead() {
        String oldMaster = randomKey();
        String newMaster = randomKey();
        EncryptionService before = new EncryptionService(provider("it-old", Map.of("it-old", oldMaster)));
        KeyProvider duringKeys = provider("it-new", Map.of("it-old", oldMaster, "it-new", newMaster));
        EncryptionService during = new EncryptionService(duringKeys);
        EncryptionService after = new EncryptionService(provider("it-new", Map.of("it-new", newMaster)));

        UUID user = newUser();
        String stored = new RowEncryptor(freshService(before)).encrypt(user, "transactions.notes:7", "rent share");
        assertThat(jdbc.queryForObject("SELECT encryption_key_id FROM user_data_keys WHERE user_id = ?",
                String.class, user)).isEqualTo("it-old");

        ColumnRekeyTarget target = new ColumnRekeyTarget("user_data_keys", "wrapped_key", "encryption_key_id",
                Kind.BINARY, jdbc, during, duringKeys);
        // Other customers' rows, if any, are under the suite's own master, which this rotation
        // cannot read; they are counted as failed and left alone. Only this customer's row matters.
        RekeyTarget.Outcome outcome = target.rekeyBatch(100_000);

        assertThat(outcome.rekeyed()).isGreaterThanOrEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT encryption_key_id FROM user_data_keys WHERE user_id = ?",
                String.class, user)).isEqualTo("it-new");
        // A server that has only the new master still reads the value written before the rotation.
        assertThat(new RowEncryptor(freshService(after)).decrypt(user, "transactions.notes:7", stored))
                .isEqualTo("rent share");
    }

    @Test
    void theRekeySweepKnowsAboutCustomerKeys() {
        assertThat(registeredColumnTargets)
                .anySatisfy(t -> {
                    assertThat(t.table()).isEqualTo("user_data_keys");
                    assertThat(t.keyIdColumn()).isEqualTo("encryption_key_id");
                });
    }

    // ── helpers ──────────────────────────────────────────────────────────────────────────────

    private UserKeyService freshService(EncryptionService master) {
        return new UserKeyService(jdbc, master, transactionManager);
    }

    private UUID newUser() {
        User user = new User();
        user.setEmail("userkeys-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("User Keys Test");
        UUID id = userRepository.save(user).getId();
        createdUsers.add(id);
        return id;
    }

    private long rowCount(UUID user) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM user_data_keys WHERE user_id = ?", Long.class, user);
    }

    private String activeMasterKeyId() {
        return encryption.encryptBytes("probe".getBytes(StandardCharsets.UTF_8)).keyId();
    }

    private static int indexOf(byte[] haystack, byte[] needle) {
        outer:
        for (int i = 0; i + needle.length <= haystack.length; i++) {
            for (int j = 0; j < needle.length; j++) {
                if (haystack[i + j] != needle[j]) continue outer;
            }
            return i;
        }
        return -1;
    }

    private static String randomKey() {
        byte[] raw = new byte[32];
        new java.security.SecureRandom().nextBytes(raw);
        return Base64.getEncoder().encodeToString(raw);
    }

    private static KeyProvider provider(String activeKeyId, Map<String, String> keys) {
        CryptoProperties properties = new CryptoProperties();
        properties.setActiveKeyId(activeKeyId);
        properties.setKeys(new LinkedHashMap<>(keys));
        return new EnvironmentKeyProvider(properties);
    }
}
