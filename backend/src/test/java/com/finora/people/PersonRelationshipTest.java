package com.finora.people;

import org.junit.jupiter.api.Test;

import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

class PersonRelationshipTest {

    @Test
    void serviceTagsNameTheirCategory() {
        assertThat(PersonRelationship.LANDLORD.categoryName()).contains("Rent");
        assertThat(PersonRelationship.TUTOR.categoryName()).contains("Education");
        assertThat(PersonRelationship.DOCTOR.categoryName()).contains("Health");
        for (PersonRelationship help : new PersonRelationship[]{PersonRelationship.COOK, PersonRelationship.MAID,
                PersonRelationship.DRIVER, PersonRelationship.GARDENER, PersonRelationship.WATCHMAN, PersonRelationship.DHOBI}) {
            assertThat(help.categoryName()).as(help.name()).contains("Household help");
            assertThat(help.group()).isEqualTo(PersonRelationship.Group.SERVICE);
        }
    }

    @Test
    void onlyServiceTagsFile() {
        assertThat(Arrays.stream(PersonRelationship.values())
                .filter(r -> r.categoryName().isPresent()))
                .allMatch(r -> r.group() == PersonRelationship.Group.SERVICE);
        assertThat(PersonRelationship.FRIEND.categoryName()).isEmpty();
        assertThat(PersonRelationship.SPOUSE.categoryName()).isEmpty();
        assertThat(PersonRelationship.OTHER.categoryName()).isEmpty();
    }

    @Test
    void exactlyTheFamilyTagsAreFamily() {
        assertThat(Arrays.stream(PersonRelationship.values()).filter(PersonRelationship::family))
                .containsExactly(PersonRelationship.SPOUSE, PersonRelationship.PARENT, PersonRelationship.CHILD,
                        PersonRelationship.SIBLING, PersonRelationship.RELATIVE);
        assertThat(PersonRelationship.FLATMATE.family()).isFalse();
        assertThat(PersonRelationship.COOK.family()).isFalse();
    }

    @Test
    void theListMatchesV349() {
        // V349's CHECK lists these 18, in this order; a value here and not there fails on save.
        assertThat(Arrays.stream(PersonRelationship.values()).map(Enum::name)).containsExactly(
                "SPOUSE", "PARENT", "CHILD", "SIBLING", "RELATIVE",
                "FRIEND", "FLATMATE", "COLLEAGUE",
                "LANDLORD", "TUTOR", "DOCTOR",
                "COOK", "MAID", "DRIVER", "GARDENER", "WATCHMAN", "DHOBI",
                "OTHER");
    }
}
