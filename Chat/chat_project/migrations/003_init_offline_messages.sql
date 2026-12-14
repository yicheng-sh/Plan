-- V1.0 Module 3: Offline ciphertext message queue (Zero-Knowledge: ciphertext only, deleted immediately on ACK)
CREATE TABLE IF NOT EXISTS `offline_messages` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `server_msg_id` VARCHAR(36) NOT NULL,
    `client_msg_id` VARCHAR(36) NOT NULL,
    `sender_id` BIGINT UNSIGNED NOT NULL,
    `receiver_id` BIGINT UNSIGNED NOT NULL,
    `envelope_type` TINYINT NOT NULL COMMENT '1=PreKeySignalMessage, 2=SignalMessage, 3=ControlEvent',
    `ciphertext` MEDIUMTEXT NOT NULL,
    `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_offline_server_msg_id` (`server_msg_id`),
    KEY `idx_offline_receiver_created` (`receiver_id`, `created_at`, `id`),
    KEY `idx_offline_sender_client` (`sender_id`, `client_msg_id`),
    KEY `idx_offline_created_at` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
