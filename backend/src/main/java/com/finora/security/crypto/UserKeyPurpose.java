package com.finora.security.crypto;

/**
 * What a customer's data key is for. Each purpose has its own key, so a key leaked or rotated for
 * one use says nothing about another. Stored by name in {@code user_data_keys.purpose}; the
 * column's check constraint lists the same names.
 */
public enum UserKeyPurpose {
    /** Encrypting text stored in a customer's rows ({@link RowEncryptor}). */
    ROW
}
