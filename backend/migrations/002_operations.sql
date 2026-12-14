-- 先执行 001_mysql.sql。仅新增现场业务表，发布前后的计划保存在同一行。
CREATE TABLE IF NOT EXISTS approvals (
    id VARCHAR(128) PRIMARY KEY,
    activity_id VARCHAR(128) NOT NULL,
    candidate_id VARCHAR(128) NOT NULL UNIQUE,
    actor_id VARCHAR(128) NOT NULL,
    decision VARCHAR(16) NOT NULL,
    comment VARCHAR(500),
    decided_at VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS publications (
    id VARCHAR(128) PRIMARY KEY,
    activity_id VARCHAR(128) NOT NULL,
    approval_id VARCHAR(128) NOT NULL UNIQUE,
    version INT NOT NULL,
    previous JSON NOT NULL,
    published JSON NOT NULL,
    recipients JSON NOT NULL,
    UNIQUE (activity_id, version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS tasks (
    id VARCHAR(128) PRIMARY KEY,
    publication_id VARCHAR(128) NOT NULL UNIQUE,
    activity_id VARCHAR(128) NOT NULL,
    staff_id VARCHAR(128) NOT NULL,
    plan_version_id VARCHAR(128) NOT NULL,
    venue_id VARCHAR(128) NOT NULL,
    title VARCHAR(200) NOT NULL,
    status VARCHAR(16) NOT NULL,
    version INT NOT NULL,
    note VARCHAR(500),
    INDEX ix_tasks_staff_id (staff_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;

CREATE TABLE IF NOT EXISTS check_ins (
    activity_id VARCHAR(128) NOT NULL,
    participant_id VARCHAR(128) NOT NULL,
    id VARCHAR(128) NOT NULL UNIQUE,
    checked_in_at VARCHAR(32) NOT NULL,
    PRIMARY KEY (activity_id, participant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin;
