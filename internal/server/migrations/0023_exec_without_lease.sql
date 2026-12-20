-- A lab exec that Admin ran on a free Mac, without a Lease (ADR 0008), is
-- marked in the Exec record. Lines written before this are under a Lease.
ALTER TABLE exec_record ADD COLUMN without_lease INTEGER NOT NULL DEFAULT 0 CHECK (without_lease IN (0, 1));
