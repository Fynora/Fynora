package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Relationship tags on person settings, and old apps that still send only {@code family}. */
class PersonRelationshipSettingsIT extends AbstractIntegrationTest {

    @Autowired private PeopleService people;
    @Autowired private PeopleData peopleData;
    @Autowired private UserRepository userRepository;
    @Autowired private JdbcTemplate jdbc;

    private UUID userId;

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("relationship-settings-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Relationship User");
        userId = userRepository.save(u).getId();
    }

    private void tag(String key, PersonRelationship r) {
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(key, null, r, null));
    }

    private void oldAppFamily(String key, boolean family) {
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(key, family));
    }

    private String stored(String key) {
        return jdbc.queryForObject("SELECT coalesce(relationship, 'none') || '/' || family FROM person_settings "
                + "WHERE user_id = ? AND person_key = ?", String.class, userId, key);
    }

    @Test
    void familyOnlyTrueSetsRelative() {
        oldAppFamily("vpa:mom.k", true);
        assertThat(stored("vpa:mom.k")).isEqualTo("RELATIVE/true");
    }

    @Test
    void familyOnlyTrueKeepsSpouse() {
        tag("vpa:wife.k", PersonRelationship.SPOUSE);
        oldAppFamily("vpa:wife.k", true);
        assertThat(stored("vpa:wife.k")).isEqualTo("SPOUSE/true");
    }

    @Test
    void familyOnlyTrueOverAFriendMakesThemRelative() {
        tag("vpa:pal.k", PersonRelationship.FRIEND);
        oldAppFamily("vpa:pal.k", true);
        assertThat(stored("vpa:pal.k")).isEqualTo("RELATIVE/true");
    }

    @Test
    void familyOnlyFalseClearsSibling() {
        tag("vpa:bro.k", PersonRelationship.SIBLING);
        oldAppFamily("vpa:bro.k", false);
        assertThat(stored("vpa:bro.k")).isEqualTo("none/false");
    }

    @Test
    void familyOnlyFalseLeavesCook() {
        tag("vpa:cook.k", PersonRelationship.COOK);
        oldAppFamily("vpa:cook.k", false);
        assertThat(stored("vpa:cook.k")).isEqualTo("COOK/false");
    }

    @Test
    void relationshipSetsTheFamilyFlag() {
        tag("vpa:dad.k", PersonRelationship.PARENT);
        assertThat(stored("vpa:dad.k")).isEqualTo("PARENT/true");
        assertThat(people.familyKeys(userId)).contains("vpa:dad.k");

        tag("vpa:dad.k", PersonRelationship.FLATMATE);
        assertThat(stored("vpa:dad.k")).isEqualTo("FLATMATE/false");
        assertThat(people.familyKeys(userId)).doesNotContain("vpa:dad.k");
    }

    @Test
    void clearRelationship() {
        tag("vpa:mom.k", PersonRelationship.PARENT);
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest("vpa:mom.k", null, null, true));
        assertThat(stored("vpa:mom.k")).isEqualTo("none/false");
    }

    @Test
    void taggingKeepsTheNameTheCustomerGave() {
        people.renamePerson(userId, new PeopleDtos.PersonNameRequest("vpa:mom.k", "Mom"));
        tag("vpa:mom.k", PersonRelationship.PARENT);
        assertThat(jdbc.queryForObject("SELECT display_name FROM person_settings WHERE user_id = ? AND person_key = ?",
                String.class, userId, "vpa:mom.k")).isEqualTo("Mom");
    }

    @Test
    void personDetailCarriesRelationship() {
        tag("vpa:maid.k", PersonRelationship.MAID);
        assertThat(people.person(userId, "vpa:maid.k").relationship()).isEqualTo(PersonRelationship.MAID);
        assertThat(people.person(userId, "vpa:nobody.k").relationship()).isNull();
    }

    @Test
    void exportCarriesRelationship() {
        tag("vpa:maid.k", PersonRelationship.MAID);
        assertThat(peopleData.exportFor(userId).people())
                .anySatisfy(p -> {
                    assertThat(p.personKey()).isEqualTo("vpa:maid.k");
                    assertThat(p.relationship()).isEqualTo("MAID");
                });
    }

    @Test
    void aRequestThatSaysNothingIsRefused() {
        assertThatThrownBy(() -> people.setPersonSettings(userId,
                new PeopleDtos.PersonSettingsRequest("vpa:mom.k", null, null, null)))
                .isInstanceOf(com.finora.exception.ApiException.class);
    }

    @Test
    void aKeyThatIsNotOnePersonIsRefused() {
        assertThatThrownBy(() -> tag("cut:abc", PersonRelationship.COOK))
                .isInstanceOf(com.finora.exception.ApiException.class);
    }
}
