-- V1.0 Module 4: E2EE Public Key Bundles (Zero-Knowledge: PUBLIC keys only, never private keys)
CREATE TABLE IF NOT EXISTS `device_keys` (
    `user_id` BIGINT UNSIGNED NOT NULL,
    `registration_id` INT UNSIGNED NOT NULL,
    `identity_pub_key` TEXT NOT NULL,
    `signed_prekey_id` INT UNSIGNED NOT NULL,
    `signed_prekey_pub` TEXT NOT NULL,
    `signed_prekey_sig` TEXT NOT NULL,
    `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `one_time_prekeys` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT UNSIGNED NOT NULL,
    `key_id` INT UNSIGNED NOT NULL,
    `public_key` TEXT NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_otpk_user_key` (`user_id`, `key_id`),
    KEY `idx_otpk_user_id` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
