package com.finora.architecture;

import com.finora.architecture.registry.GuardianRule;
import com.finora.architecture.registry.GuardianSelfTest;
import com.tngtech.archunit.core.domain.JavaAccess;
import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaCodeUnit;
import com.tngtech.archunit.core.domain.JavaCodeUnitAccess;
import com.tngtech.archunit.core.domain.JavaConstructorCall;
import com.tngtech.archunit.core.domain.JavaFieldAccess;
import com.tngtech.archunit.core.domain.JavaMember;
import com.tngtech.archunit.core.domain.JavaModifier;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import org.junit.jupiter.api.Test;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * No two classes may need each other while their static fields are being set up.
 *
 * <p>The JVM lets one thread at a time run a class's static initialiser, and any other thread that
 * needs the class waits. When A's initialiser needs B and B's needs A, a thread entering through A and
 * another entering through B each wait for the other for ever. Nothing times out, nothing is logged,
 * and every later thread that touches either class freezes too. On one thread it always works, so an
 * ordinary test cannot see it: {@code CsvParser} and {@code TransactionNormalizer} were such a pair
 * from #2999, and showed up only as a CI job that sometimes froze until its time limit.
 *
 * <p>What an initialiser needs is followed through the methods and constructors it calls. A call
 * through an interface or an overridden method is followed only to the method named in the code.
 *
 * <p>To fix a failure, move the shared value to a class that needs neither, as
 * {@code AmountColumns} and {@code BalanceColumns} do.
 */
class StaticInitializerCycleTest {

    @GuardianRule(
            id = "FG-036",
            category = GuardianRule.Category.CORRECTNESS,
            intent = "No two classes' static initialisers need each other; two threads entering from "
                    + "different ends freeze for ever.",
            source = "Incident: CsvParser and TransactionNormalizer (#2999) froze two main CI runs on 2026-12-26",
            introduced = "2026-12-26",
            owner = "architecture",
            verification = GuardianRule.Verification.SELF_TEST)
    @Test
    void noStaticInitialisersNeedEachOther() {
        assertThat(cyclesAmong(ProductionClasses.INSTANCE)).isEmpty();
    }

    @GuardianSelfTest(rule = "FG-036")
    @Test
    void aCycleIsFound_directlyOrThroughAMethod_andAOneWayNeedIsNot() {
        Iterable<JavaClass> samples = new ClassFileImporter().importClasses(
                Left.class, Right.class, ThroughAMethod.class, Helper.class, BackAgain.class, OneWay.class);

        assertThat(cyclesAmong(samples)).containsExactlyInAnyOrder(
                Set.of(Left.class.getName(), Right.class.getName()),
                Set.of(ThroughAMethod.class.getName(), BackAgain.class.getName()));
    }

    static class Left {
        static final Object VALUE = new Object();
        static final Object OTHER = Right.VALUE;
    }

    static class Right {
        static final Object VALUE = new Object();
        static final Object OTHER = Left.VALUE;
    }

    static class ThroughAMethod {
        static final Object VALUE = Helper.read();
        static Object make() {
            return new Object();
        }
    }

    static class Helper {
        static Object read() {
            return BackAgain.VALUE;
        }
    }

    static class BackAgain {
        static final Object VALUE = ThroughAMethod.make();
    }

    static class OneWay {
        static final Object VALUE = Left.VALUE;
    }

    /** Each set of classes whose static initialisers can all be reached from one another. */
    private static Set<Set<String>> cyclesAmong(Iterable<JavaClass> classes) {
        Map<JavaClass, Set<JavaClass>> neededBy = new HashMap<>();
        for (JavaClass javaClass : classes) {
            if (javaClass.getStaticInitializer().isPresent()) {
                neededBy.put(javaClass, neededToInitialise(javaClass));
            }
        }
        Set<Set<String>> cycles = new HashSet<>();
        neededBy.forEach((javaClass, needed) -> {
            Set<String> cycle = new TreeSet<>();
            for (JavaClass other : needed) {
                if (neededBy.getOrDefault(other, Set.of()).contains(javaClass)) cycle.add(other.getName());
            }
            if (!cycle.isEmpty()) {
                cycle.add(javaClass.getName());
                cycles.add(cycle);
            }
        });
        return cycles;
    }

    /** Every other class that is initialised, directly or in turn, while {@code start} is. */
    private static Set<JavaClass> neededToInitialise(JavaClass start) {
        Set<JavaClass> initialised = new HashSet<>();
        Set<JavaCodeUnit> run = new HashSet<>();
        Deque<JavaCodeUnit> toRun = new ArrayDeque<>();
        initialise(start, initialised, toRun);
        while (!toRun.isEmpty()) {
            JavaCodeUnit unit = toRun.pop();
            if (!run.add(unit)) continue;
            for (JavaAccess<?> access : unit.getAccessesFromSelf()) {
                access.getTarget().resolveMember().ifPresent(member -> {
                    if (initialisesItsClass(access, member)) initialise(member.getOwner(), initialised, toRun);
                    if (access instanceof JavaCodeUnitAccess<?> && member instanceof JavaCodeUnit called) toRun.push(called);
                });
            }
        }
        initialised.remove(start);
        return initialised;
    }

    private static void initialise(JavaClass javaClass, Set<JavaClass> initialised, Deque<JavaCodeUnit> toRun) {
        if (!initialised.add(javaClass)) return;
        javaClass.getStaticInitializer().ifPresent(toRun::push);
        javaClass.getRawSuperclass().ifPresent(parent -> initialise(parent, initialised, toRun));
    }

    private static boolean initialisesItsClass(JavaAccess<?> access, JavaMember member) {
        return access instanceof JavaConstructorCall
                || (access instanceof JavaFieldAccess || access instanceof JavaCodeUnitAccess<?>)
                && member.getModifiers().contains(JavaModifier.STATIC);
    }
}
