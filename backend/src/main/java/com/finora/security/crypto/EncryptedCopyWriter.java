package com.finora.security.crypto;

import jakarta.annotation.PostConstruct;
import jakarta.persistence.Column;
import jakarta.persistence.EntityManagerFactory;
import jakarta.persistence.Table;
import org.hibernate.engine.spi.SessionFactoryImplementor;
import org.hibernate.event.service.spi.EventListenerRegistry;
import org.hibernate.event.spi.EventType;
import org.hibernate.event.spi.PreInsertEvent;
import org.hibernate.event.spi.PreInsertEventListener;
import org.hibernate.event.spi.PreUpdateEvent;
import org.hibernate.event.spi.PreUpdateEventListener;
import org.hibernate.persister.entity.EntityPersister;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;

/**
 * Keeps every {@link EncryptedCopyOf} field in step with its clear field as rows are saved (FYN-05
 * phase 3a, design {@code docs/security/fyn-05-row-field-encryption-design.md} §6).
 *
 * <h2>The one rule: a copy is right or it is null</h2>
 * The clear column stays the value the product reads, so a copy that cannot be written must not cost
 * the customer their import, and a copy that no longer matches must not survive to be trusted later:
 * <ul>
 *   <li>New row, table switched on: the copy is written.</li>
 *   <li>Clear value changed: the copy is rewritten, or set to null when the table is switched off.</li>
 *   <li>Clear value unchanged: the copy is left alone. Rows that have none are the backfill's work
 *       (phase 3b), so saving an old row for another reason never creates a key or a copy.</li>
 *   <li>Encryption fails: the copy is null, the failure is logged, the save goes on.</li>
 * </ul>
 *
 * <h2>Why a Hibernate event and not {@code @PrePersist} or the setter</h2>
 * The copy is bound to the row id, which Hibernate has not assigned yet when {@code @PrePersist}
 * runs. It also covers every present and future save of the entity, not the ones somebody remembered.
 */
@Component
public class EncryptedCopyWriter implements PreInsertEventListener, PreUpdateEventListener {

    private static final Logger log = LoggerFactory.getLogger(EncryptedCopyWriter.class);

    private final transient EntityManagerFactory entityManagerFactory;
    private final transient RowEncryptor encryptor;
    private final transient RowEncryptionProperties properties;

    private final transient Map<String, Plan> plans = new HashMap<>();

    public EncryptedCopyWriter(EntityManagerFactory entityManagerFactory, RowEncryptor encryptor,
                               RowEncryptionProperties properties) {
        this.entityManagerFactory = entityManagerFactory;
        this.encryptor = encryptor;
        this.properties = properties;
    }

    /** @param place {@code <table>.<clear column>}, the fixed half of the encryption context */
    record Copy(int clear, int encrypted, String place) {
    }

    record Plan(String table, int userId, List<Copy> copies) {
    }

    @PostConstruct
    void register() {
        SessionFactoryImplementor factory = entityManagerFactory.unwrap(SessionFactoryImplementor.class);
        factory.getMappingMetamodel().forEachEntityDescriptor(persister -> {
            Plan plan = planFor(persister);
            if (plan != null) plans.put(persister.getEntityName(), plan);
        });
        EventListenerRegistry registry = factory.getServiceRegistry().getService(EventListenerRegistry.class);
        registry.appendListeners(EventType.PRE_INSERT, this);
        registry.appendListeners(EventType.PRE_UPDATE, this);

        Set<String> known = new TreeSet<>();
        plans.values().forEach(plan -> known.add(plan.table()));
        Set<String> unknown = new HashSet<>(switchedOn());
        unknown.removeAll(known);
        if (!unknown.isEmpty()) {
            // Not a refusal to start: after a rollback the older build may not know a newer table, and
            // that must not keep it down. Nothing is lost either way, the clear column still has it.
            log.error("FINORA_ROW_ENCRYPTION_TABLES names {} which this build has no encrypted copies for."
                    + " Known tables: {}.", unknown, known);
        }
        Set<String> active = new TreeSet<>(switchedOn());
        active.retainAll(known);
        log.info("Encrypted copies are written for: {}.", active.isEmpty() ? "no table" : active);
    }

    /** The tables that have encrypted copies, whether or not they are switched on. */
    Map<String, Plan> plans() {
        return plans;
    }

    @Override
    public boolean onPreInsert(PreInsertEvent event) {
        Plan plan = plans.get(event.getPersister().getEntityName());
        if (plan != null && switchedOn().contains(plan.table())) {
            write(plan, plan.copies(), true, event.getPersister(), event.getEntity(), event.getId(), event.getState());
        }
        return false;
    }

    @Override
    public boolean onPreUpdate(PreUpdateEvent event) {
        Plan plan = plans.get(event.getPersister().getEntityName());
        if (plan == null) return false;
        Object[] old = event.getOldState();
        Object[] state = event.getState();
        List<Copy> changed = new ArrayList<>();
        for (Copy copy : plan.copies()) {
            // No old state (a detached row reattached): whether a value changed is unknown, so it is
            // treated as changed. A needless rewrite is harmless, a stale copy is not.
            if (old == null || !Objects.equals(old[copy.clear()], state[copy.clear()])) {
                changed.add(copy);
            } else if (!Objects.equals(old[copy.encrypted()], state[copy.encrypted()])) {
                // save() of an object other than the loaded one copied its every field over, and that
                // object never had this copy. The value is the same, so the stored copy is still right.
                put(event.getPersister(), event.getEntity(), state, copy, (String) old[copy.encrypted()]);
            }
        }
        write(plan, changed, switchedOn().contains(plan.table()),
                event.getPersister(), event.getEntity(), event.getId(), state);
        return false;
    }

    /** @param encrypt false clears the copies. Also what happens to the rest of a row once one of its
     *                values fails: the cause (no key to be had) is the same for all of them, and
     *                waiting it out once per column would hold up the customer's save. A row that
     *                belongs to no customer has no key, so it gets no copy; that is not a failure. */
    private void write(Plan plan, List<Copy> copies, boolean encrypt, EntityPersister persister, Object entity,
                       Object id, Object[] state) {
        encrypt = encrypt && state[plan.userId()] != null;
        for (Copy copy : copies) {
            String value = null;
            if (encrypt) {
                try {
                    value = encryptor.encrypt((UUID) state[plan.userId()], copy.place() + ":" + id,
                            (String) state[copy.clear()]);
                } catch (RuntimeException e) {
                    // Never the value. An EncryptionException's own message names only key versions and
                    // causes, so it is safe to log; any other exception gets its type alone.
                    log.error("No encrypted copy written for {} row {}, nor for its remaining columns: {}",
                            copy.place(), id,
                            e instanceof EncryptionException ? e.getMessage() : e.getClass().getSimpleName());
                    encrypt = false;
                }
            }
            put(persister, entity, state, copy, value);
        }
    }

    /** Both places Hibernate looks: the array this statement is written from, and the entity, which
     *  would otherwise look changed at the next flush and be written a second time. */
    private static void put(EntityPersister persister, Object entity, Object[] state, Copy copy, String value) {
        state[copy.encrypted()] = value;
        persister.setValue(entity, copy.encrypted(), value);
    }

    private Set<String> switchedOn() {
        Set<String> tables = new HashSet<>();
        for (String table : properties.getDualWriteTables()) {
            if (table != null && !table.isBlank()) tables.add(table.trim());
        }
        return tables;
    }

    /** Null for an entity with no encrypted copy. A wrong annotation stops startup, so it is found by
     *  the first test that starts the application rather than by a missing copy in production. */
    private static Plan planFor(EntityPersister persister) {
        Class<?> type = persister.getMappedClass();
        List<String> names = Arrays.asList(persister.getPropertyNames());
        List<Copy> copies = new ArrayList<>();
        Table table = type.getAnnotation(Table.class);
        for (Field field : type.getDeclaredFields()) {
            EncryptedCopyOf marker = field.getAnnotation(EncryptedCopyOf.class);
            if (marker == null) continue;
            int encrypted = names.indexOf(field.getName());
            int clear = names.indexOf(marker.value());
            if (table == null || encrypted < 0 || clear < 0) {
                throw new IllegalStateException(type.getName() + "." + field.getName()
                        + " is marked as an encrypted copy of '" + marker.value() + "', which is not mapped here.");
            }
            copies.add(new Copy(clear, encrypted, table.name() + "." + columnOf(type, marker.value())));
        }
        if (table == null || copies.isEmpty()) return null;
        int userId = names.indexOf("userId");
        if (userId < 0 || persister.getIdentifierType().getReturnedClass() != UUID.class) {
            throw new IllegalStateException(type.getName() + " has encrypted copies but no userId or no UUID id.");
        }
        return new Plan(table.name(), userId, List.copyOf(copies));
    }

    private static String columnOf(Class<?> type, String field) {
        try {
            Column column = type.getDeclaredField(field).getAnnotation(Column.class);
            if (column != null && !column.name().isEmpty()) return column.name();
        } catch (NoSuchFieldException e) {
            throw new IllegalStateException(type.getName() + " has no field " + field, e);
        }
        throw new IllegalStateException(type.getName() + "." + field + " needs an explicit column name:"
                + " it is part of what its encrypted copy is bound to.");
    }
}
