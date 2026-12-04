package com.finora.people;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * People spec Part 8: a person's label is made only in {@link PersonNames}, so the name a user gives
 * someone reaches every people screen, those built later too -- a joined person (Part 5), the Split
 * screen (Part 7) and the shared summary (Part 10) live in this package. Code here that reaches for
 * the bank's name directly would show "RAHUL KUMAR S" to a user who renamed him "Rahul".
 */
class PersonLabelGuardTest {

    @Test
    void everyPeopleLabelGoesThroughPersonNames() throws IOException {
        List<String> offenders;
        try (Stream<Path> files = Files.walk(Path.of("src/main/java/com/finora/people"))) {
            offenders = files.filter(p -> p.toString().endsWith(".java"))
                    .filter(p -> !p.getFileName().toString().equals("PersonNames.java"))
                    .flatMap(p -> {
                        try {
                            return Files.readAllLines(p).stream()
                                    .filter(line -> !line.trim().startsWith("*") && !line.trim().startsWith("//"))
                                    .filter(line -> line.contains("PayeeLabel.of(") || line.contains("PayeeLabel::of"))
                                    .map(line -> p.getFileName() + ": " + line.trim());
                        } catch (IOException e) {
                            throw new java.io.UncheckedIOException(e);
                        }
                    }).toList();
        }
        assertThat(offenders).as("make person labels with PersonNames.label / PersonNames.bankLabel").isEmpty();
    }
}
