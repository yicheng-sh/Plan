-- V1.0 Module 6: Encrypted media objects index (Zero-Knowledge: ciphertext blobs only, auto-purged after 7 days)
CREATE TABLE IF NOT EXISTS `media_objects` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `object_key` VARCHAR(128) NOT NULL,
    `uploader_id` BIGINT UNSIGNED NOT NULL,
    `size_bytes` BIGINT UNSIGNED NOT NULL,
    `expires_at` DATETIME NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_media_object_key` (`object_key`),
    KEY `idx_media_expires_at` (`expires_at`),
    KEY `idx_media_uploader_id` (`uploader_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
