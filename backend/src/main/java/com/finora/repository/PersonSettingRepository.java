package com.finora.repository;

import com.finora.entity.PersonSetting;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.UUID;

/** Per-person settings (V281). */
public interface PersonSettingRepository extends JpaRepository<PersonSetting, UUID> {
    List<PersonSetting> findByUserId(UUID userId);

    java.util.Optional<PersonSetting> findByUserIdAndPersonKey(UUID userId, String personKey);

    /** Set the family switch -- one statement, so two taps at once cannot both insert. */
    @Modifying(flushAutomatically = true)
    @Query(value = """
           INSERT INTO person_settings (id, user_id, person_key, family)
           VALUES (gen_random_uuid(), :userId, :personKey, :family)
           ON CONFLICT (user_id, person_key) DO UPDATE SET family = EXCLUDED.family
           """, nativeQuery = true)
    int upsert(@Param("userId") UUID userId, @Param("personKey") String personKey, @Param("family") boolean family);

    /** Sets (or, with null, clears) the relationship tag and the family flag that follows it -- one
     *  statement, so two taps at once cannot both insert. The name the user gave is left alone. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query(value = """
           INSERT INTO person_settings (id, user_id, person_key, family, relationship)
           VALUES (gen_random_uuid(), :userId, :personKey, :family, :relationship)
           ON CONFLICT (user_id, person_key) DO UPDATE SET family = EXCLUDED.family,
                                                           relationship = EXCLUDED.relationship
           """, nativeQuery = true)
    int upsertRelationship(@Param("userId") UUID userId, @Param("personKey") String personKey,
                           @Param("relationship") String relationship, @Param("family") boolean family);

    /** Sets (or, with null, clears) the name; a new row starts not family, an existing row keeps it. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query(value = """
           INSERT INTO person_settings (id, user_id, person_key, family, display_name)
           VALUES (gen_random_uuid(), :userId, :personKey, false, :displayName)
           ON CONFLICT (user_id, person_key) DO UPDATE SET display_name = EXCLUDED.display_name
           """, nativeQuery = true)
    int upsertDisplayName(@Param("userId") UUID userId, @Param("personKey") String personKey,
                          @Param("displayName") String displayName);

    /** AccountPurgeSweepService, through PeopleRepository: the users row is anonymized, not deleted,
     *  so the ON DELETE CASCADE never fires there. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM PersonSetting x WHERE x.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);
}
