-- 在 002_operations.sql 后应用。仅增加现场配置、投递结果和业务记录。
CREATE TABLE IF NOT EXISTS operation_settings (
    activity_id VARCHAR(128) PRIMARY KEY,
    staff_id VARCHAR(128),
    qr_token VARCHAR(128) NOT NULL,
    opens_at VARCHAR(32),
    closes_at VARCHAR(32)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS deliveries (
    id VARCHAR(128) PRIMARY KEY,
    activity_id VARCHAR(128) NOT NULL,
    source_id VARCHAR(128) NOT NULL,
    plan_version_id VARCHAR(128) NOT NULL,
    recipient_id VARCHAR(128) NOT NULL,
    message VARCHAR(500) NOT NULL,
    created_at VARCHAR(32) NOT NULL,
    status VARCHAR(16) NOT NULL,
    attempts INT NOT NULL,
    INDEX ix_deliveries_activity_id (activity_id),
    INDEX ix_deliveries_recipient_id (recipient_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS operation_entries (
    id VARCHAR(128) PRIMARY KEY,
    activity_id VARCHAR(128) NOT NULL,
    actor_id VARCHAR(128) NOT NULL,
    target_id VARCHAR(128) NOT NULL,
    kind VARCHAR(32) NOT NULL,
    created_at VARCHAR(32) NOT NULL,
    details JSON NOT NULL,
    INDEX ix_operation_entries_activity_id (activity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
