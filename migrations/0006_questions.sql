-- 1 when a plan only asks something: nothing changes from that night on, so nothing is compared.
ALTER TABLE plans ADD COLUMN asks INTEGER NOT NULL DEFAULT 0;
