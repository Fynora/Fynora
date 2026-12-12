package com.finora.security.crypto;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Marks an entity field as the encrypted copy of another text field of the same entity (FYN-05
 * phase 3a). {@link EncryptedCopyWriter} fills it as the row is saved; no other code may set it.
 *
 * <p>The entity needs a {@code userId} and a {@code UUID} id: the copy is encrypted under that
 * customer's key and bound to {@code <table>.<clear column>:<row id>}.
 *
 * <p>SQL that changes the clear column without going through the entity (a bulk update, an
 * {@code @SQLDelete}) is not seen by the writer and must clear the copy itself.
 */
@Target(ElementType.FIELD)
@Retention(RetentionPolicy.RUNTIME)
public @interface EncryptedCopyOf {
    /** The Java field name of the clear value. */
    String value();
}
