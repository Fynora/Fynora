-- Encryption key rotation (docs/operations/runbooks/encryption-key-rotation.md).
--
-- A stored statement file is re-encrypted by writing a NEW object under the active key and pointing
-- every row at it. The old object still holds the bytes under the old key, so it has to be deleted,
-- and the delete happens after the rows commit. If the process stops between the two, no row names
-- the old object any more and nothing could ever find it again -- it would sit in the bucket,
-- readable with the very key the rotation exists to retire, and the "nothing left under the old
-- key" count would say zero.
--
-- This table closes that gap. The old key is written here in the same transaction that repoints
-- the rows, and the row is only marked deleted once the object is gone. A rotation is finished when
-- no value is left under the old key AND no row here is waiting.
CREATE TABLE encryption_rekey_retired_objects (
    object_key VARCHAR(512) PRIMARY KEY,
    retired_at TIMESTAMPTZ  NOT NULL,
    deleted_at TIMESTAMPTZ
);

CREATE INDEX ix_encryption_rekey_retired_objects_pending
    ON encryption_rekey_retired_objects (retired_at)
    WHERE deleted_at IS NULL;

COMMENT ON TABLE encryption_rekey_retired_objects IS
    'Stored objects replaced by a re-encrypted copy during a key rotation. deleted_at is set once '
    'the old object has been removed from storage; a NULL means it is still there.';
