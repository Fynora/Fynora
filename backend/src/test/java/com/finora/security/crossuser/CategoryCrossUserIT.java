package com.finora.security.crossuser;

import com.finora.entity.Category;
import com.finora.repository.CategoryRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpMethod;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** FYN-16: {@code CategoryController}, {@code /api/v1/categories/{id}}. */
class CategoryCrossUserIT extends CrossUserRefusalSupport {

    @Autowired private CategoryRepository categories;

    private Category ownersCategory;
    private final String ownersName = "Owner category " + UUID.randomUUID().toString().substring(0, 8);

    @BeforeEach
    void storeTheOwnersCategory() {
        ownersCategory = category(owner.getId(), ownersName);
    }

    private Category category(UUID userId, String name) {
        Category category = new Category();
        category.setUserId(userId);
        category.setName(name);
        return categories.save(category);
    }

    @Test
    void anotherCustomerCannotRenameTheCategory() {
        Map<String, Object> rename = Map.of("name", "Taken over");

        assertRefused(call(intruder, HttpMethod.PATCH, "/api/v1/categories/" + ownersCategory.getId(), rename), ownersName);

        assertThat(categories.findById(ownersCategory.getId()).orElseThrow().getName()).isEqualTo(ownersName);
        assertReached(call(owner, HttpMethod.PATCH, "/api/v1/categories/" + ownersCategory.getId(), rename));
    }

    @Test
    void anotherCustomerCannotReadTheCategorysUsage() {
        assertRefused(call(intruder, HttpMethod.GET, "/api/v1/categories/" + ownersCategory.getId() + "/usage"), ownersName);

        assertReached(call(owner, HttpMethod.GET, "/api/v1/categories/" + ownersCategory.getId() + "/usage"));
    }

    @Test
    void anotherCustomerCannotDeleteTheCategory() {
        assertRefused(call(intruder, HttpMethod.DELETE, "/api/v1/categories/" + ownersCategory.getId()), ownersName);

        assertThat(categories.findById(ownersCategory.getId())).isPresent();
        assertReached(call(owner, HttpMethod.DELETE, "/api/v1/categories/" + ownersCategory.getId()));
    }

    /** The second id, in the query string: the intruder deletes their own category and asks for its
     *  rows to be moved onto the owner's. */
    @Test
    void anotherCustomersCategoryCannotBeTheTargetOfAReassignment() {
        Category intrudersOwn = category(intruder.getId(), "Intruder category " + UUID.randomUUID().toString().substring(0, 8));

        assertRefused(call(intruder, HttpMethod.DELETE,
                "/api/v1/categories/" + intrudersOwn.getId() + "?reassignTo=" + ownersCategory.getId()), ownersName);

        assertThat(categories.findById(intrudersOwn.getId()))
                .as("a refused delete leaves the intruder's own category in place").isPresent();
        Category control = category(owner.getId(), "Owner second " + UUID.randomUUID().toString().substring(0, 8));
        assertReached(call(owner, HttpMethod.DELETE,
                "/api/v1/categories/" + control.getId() + "?reassignTo=" + ownersCategory.getId()));
    }
}
