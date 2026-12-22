-- V1.4 & V1.5.2 Schema alignment migration (idempotent for MySQL 8.0+)
-- Aligns SQL migrations 001-006 100% with GORM AutoMigrate models:
--   1. Adds users.allow_search_by_username (BOOLEAN NOT NULL DEFAULT TRUE)
--   2. Adds users.token_version (BIGINT UNSIGNED NOT NULL DEFAULT 1)
--   3. Creates friend_requests table with exact unique & secondary indexes

-- 1. Idempotently add users.allow_search_by_username
SET @col_allow_search := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'users'
      AND COLUMN_NAME = 'allow_search_by_username'
);
SET @sql_allow_search := IF(
    @col_allow_search = 0,
    'ALTER TABLE `users` ADD COLUMN `allow_search_by_username` BOOLEAN NOT NULL DEFAULT TRUE AFTER `hide_read_receipt`',
    'SELECT 1'
);
PREPARE stmt_allow_search FROM @sql_allow_search;
EXECUTE stmt_allow_search;
DEALLOCATE PREPARE stmt_allow_search;

-- 2. Idempotently add users.token_version
SET @col_token_version := (
    SELECT COUNT(*)
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'users'
      AND COLUMN_NAME = 'token_version'
);
SET @sql_token_version := IF(
    @col_token_version = 0,
    'ALTER TABLE `users` ADD COLUMN `token_version` BIGINT UNSIGNED NOT NULL DEFAULT 1 AFTER `allow_search_by_username`',
    'SELECT 1'
);
PREPARE stmt_token_version FROM @sql_token_version;
EXECUTE stmt_token_version;
DEALLOCATE PREPARE stmt_token_version;

-- 3. Create friend_requests table matching http_model.FriendRequest
CREATE TABLE IF NOT EXISTS `friend_requests` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `from_user_id` BIGINT UNSIGNED NOT NULL,
    `to_user_id` BIGINT UNSIGNED NOT NULL,
    `message` VARCHAR(120) NOT NULL DEFAULT '',
    `status` TINYINT NOT NULL DEFAULT 0 COMMENT '0=待处理, 1=已同意, 2=已拒绝',
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_friend_req_pair` (`from_user_id`, `to_user_id`),
    KEY `idx_friend_req_from` (`from_user_id`),
    KEY `idx_friend_req_to` (`to_user_id`),
    KEY `idx_friend_req_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
