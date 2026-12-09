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
-- no value is left under the old key AND no old object here is waiting.
--
-- The NEW object is written here too (replacement = TRUE), in that same transaction. Normally a
-- row names it from then on and the record is closed as kept. But the rows it was meant for can go
-- away in the same moment -- the storage sweep releasing them, an account being purged, a request
-- saving back what it loaded earlier -- and then nothing names the new object and nothing would
-- ever delete it: a customer's file kept past its deletion. After the same wait, a replacement no
-- row names is deleted.
CREATE TABLE encryption_rekey_retired_objects (
    object_key  VARCHAR(512) PRIMARY KEY,
    replacement BOOLEAN      NOT NULL DEFAULT FALSE,
    retired_at  TIMESTAMPTZ  NOT NULL,
    deleted_at  TIMESTAMPTZ,
    kept_at     TIMESTAMPTZ
);

CREATE INDEX ix_encryption_rekey_retired_objects_pending
    ON encryption_rekey_retired_objects (retired_at)
    WHERE deleted_at IS NULL AND kept_at IS NULL;

COMMENT ON TABLE encryption_rekey_retired_objects IS
    'Stored objects touched by a key rotation. replacement = FALSE: an old object replaced by a '
    're-encrypted copy; deleted_at is set once it has been removed from storage. replacement = TRUE: '
    'the new copy; kept_at is set once a row is confirmed to name it, deleted_at if none did.';
