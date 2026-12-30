-- Optional observations for a published lab job. They share the report's
-- lifetime, outside its signed body, digest, upload date and verification.
-- Zero means unavailable. No logs or additional identity fields are copied.
ALTER TABLE reports ADD COLUMN log_cpu_cores INTEGER NOT NULL DEFAULT 0 CHECK (log_cpu_cores BETWEEN 0 AND 256);
ALTER TABLE reports ADD COLUMN log_gpu_cores INTEGER NOT NULL DEFAULT 0 CHECK (log_gpu_cores BETWEEN 0 AND 256);
ALTER TABLE reports ADD COLUMN fleet_cpu_cores INTEGER NOT NULL DEFAULT 0 CHECK (fleet_cpu_cores BETWEEN 0 AND 256);
ALTER TABLE reports ADD COLUMN fleet_gpu_cores INTEGER NOT NULL DEFAULT 0 CHECK (fleet_gpu_cores BETWEEN 0 AND 256);
ALTER TABLE reports ADD COLUMN log_core_conflict INTEGER NOT NULL DEFAULT 0 CHECK (log_core_conflict IN (0, 1));
