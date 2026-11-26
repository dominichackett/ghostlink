CREATE TABLE `admin_accounts` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`username` varchar(32) NOT NULL,
	`password_hash` varchar(255) NOT NULL,
	`enabled` boolean NOT NULL,
	`must_change_password` boolean NOT NULL,
	`failed_count` int NOT NULL DEFAULT 0,
	`locked_until` datetime(3),
	`last_sign_in_at` datetime(3),
	`password_changed_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`created_by` varchar(64) NOT NULL,
	CONSTRAINT `admin_accounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_admin_accounts_username` UNIQUE(`username`)
);
--> statement-breakpoint
CREATE TABLE `admin_sessions` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`account_id` bigint unsigned NOT NULL,
	`token_hash` char(64) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`last_seen_at` datetime(3) NOT NULL,
	`absolute_expires_at` datetime(3) NOT NULL,
	CONSTRAINT `admin_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_admin_sessions_token` UNIQUE(`token_hash`)
);
--> statement-breakpoint
CREATE TABLE `cfg_audit` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`version` bigint unsigned NOT NULL,
	`part` varchar(32) NOT NULL,
	`entity_key` varchar(64) NOT NULL,
	`action` enum('CREATE','UPDATE','DELETE','RETIRE','RESTORE','SEED','AUTH') NOT NULL,
	`actor_kind` enum('ACCOUNT','SYSTEM','HOST_CLI') NOT NULL,
	`actor_account_id` bigint unsigned,
	`actor_name` varchar(64) NOT NULL,
	`at` datetime(3) NOT NULL,
	`old_value` json,
	`new_value` json,
	`remote_addr` varchar(45),
	CONSTRAINT `cfg_audit_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `cfg_beacon` (
	`id` tinyint unsigned NOT NULL,
	`moving_interval_sec` int NOT NULL,
	`stationary_interval_sec` int NOT NULL,
	`stationary_speed_kmh` int NOT NULL,
	`vhf_floor_sec` int NOT NULL,
	`max_jitter_sec` int NOT NULL,
	`cad_quiet_period_ms` int NOT NULL,
	`stale_age_sec` int NOT NULL,
	`max_gps_fix_age_sec` int NOT NULL,
	`no_contact_timeout_sec` int NOT NULL,
	`position_retention_days` int NOT NULL,
	CONSTRAINT `cfg_beacon_id` PRIMARY KEY(`id`),
	CONSTRAINT `ck_cfg_beacon_singleton` CHECK(`id` = 1)
);
--> statement-breakpoint
CREATE TABLE `cfg_call_signs` (
	`call_sign` varchar(8) NOT NULL,
	`vehicle_class` varchar(32) NOT NULL,
	`nominal_tenths` int,
	`retired` boolean NOT NULL,
	`retired_at` datetime(3),
	CONSTRAINT `cfg_call_signs_call_sign` PRIMARY KEY(`call_sign`)
);
--> statement-breakpoint
CREATE TABLE `cfg_hydration` (
	`id` tinyint unsigned NOT NULL,
	`max_age_min` int NOT NULL,
	`warning_threshold_min` int NOT NULL,
	CONSTRAINT `cfg_hydration_id` PRIMARY KEY(`id`),
	CONSTRAINT `ck_cfg_hydration_singleton` CHECK(`id` = 1)
);
--> statement-breakpoint
CREATE TABLE `cfg_loading_sites` (
	`site_code` varchar(32) NOT NULL,
	`free_minutes` int NOT NULL,
	`rate_cents` int NOT NULL,
	CONSTRAINT `cfg_loading_sites_site_code` PRIMARY KEY(`site_code`)
);
--> statement-breakpoint
CREATE TABLE `cfg_low_stock` (
	`plant_code` varchar(32) NOT NULL,
	`aggregate` enum('QUARTZITE','LIMESTONE') NOT NULL,
	`tenths` int NOT NULL,
	CONSTRAINT `cfg_low_stock_plant_code_aggregate_pk` PRIMARY KEY(`plant_code`,`aggregate`)
);
--> statement-breakpoint
CREATE TABLE `cfg_map` (
	`id` tinyint unsigned NOT NULL,
	`west` double NOT NULL,
	`south` double NOT NULL,
	`east` double NOT NULL,
	`north` double NOT NULL,
	CONSTRAINT `cfg_map_id` PRIMARY KEY(`id`),
	CONSTRAINT `ck_cfg_map_singleton` CHECK(`id` = 1)
);
--> statement-breakpoint
CREATE TABLE `cfg_meta` (
	`key` varchar(32) NOT NULL,
	`int_value` bigint NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `cfg_meta_key` PRIMARY KEY(`key`)
);
--> statement-breakpoint
CREATE TABLE `cfg_pour` (
	`id` tinyint unsigned NOT NULL,
	`volume_tolerance_tenths` int NOT NULL,
	`site_free_minutes` int NOT NULL,
	`site_rate_cents` int NOT NULL,
	CONSTRAINT `cfg_pour_id` PRIMARY KEY(`id`),
	CONSTRAINT `ck_cfg_pour_singleton` CHECK(`id` = 1)
);
--> statement-breakpoint
CREATE TABLE `cfg_return_reasons` (
	`code` tinyint unsigned NOT NULL,
	`name` varchar(32) NOT NULL,
	`label` varchar(32) NOT NULL,
	`retired` boolean NOT NULL,
	`retired_at` datetime(3),
	CONSTRAINT `cfg_return_reasons_code` PRIMARY KEY(`code`),
	CONSTRAINT `uq_cfg_return_reasons_name` UNIQUE(`name`)
);
--> statement-breakpoint
CREATE TABLE `cfg_server` (
	`id` tinyint unsigned NOT NULL,
	`radio_buffer_max_frames` int NOT NULL,
	`operational_day_offset_minutes` int NOT NULL,
	CONSTRAINT `cfg_server_id` PRIMARY KEY(`id`),
	CONSTRAINT `ck_cfg_server_singleton` CHECK(`id` = 1)
);
--> statement-breakpoint
CREATE TABLE `cfg_sites` (
	`code` varchar(32) NOT NULL,
	`kind` enum('QUARRY','PLANT','POUR_SITE') NOT NULL,
	`name` varchar(64) NOT NULL,
	`lat` double NOT NULL,
	`lon` double NOT NULL,
	CONSTRAINT `cfg_sites_code` PRIMARY KEY(`code`),
	CONSTRAINT `uq_cfg_sites_name` UNIQUE(`name`)
);
--> statement-breakpoint
CREATE TABLE `cfg_status_labels` (
	`status_key` enum('LOADED','EN_ROUTE','DUMPED_AT_HOPPER','RETURNING','ARRIVED_ON_SITE','POUR_STARTED','POUR_COMPLETE','RETURNED_TO_PLANT') NOT NULL,
	`label` varchar(32) NOT NULL,
	CONSTRAINT `cfg_status_labels_status_key` PRIMARY KEY(`status_key`)
);
--> statement-breakpoint
CREATE TABLE `cfg_theme` (
	`id` tinyint unsigned NOT NULL,
	`sunrise_local` char(5) NOT NULL,
	`sunset_local` char(5) NOT NULL,
	`to_night_below_lux` int NOT NULL,
	`to_day_above_lux` int NOT NULL,
	`theme_hold_sec` int NOT NULL,
	`driver_vibration_default` boolean NOT NULL,
	CONSTRAINT `cfg_theme_id` PRIMARY KEY(`id`),
	CONSTRAINT `ck_cfg_theme_singleton` CHECK(`id` = 1)
);
--> statement-breakpoint
CREATE TABLE `cfg_tickets` (
	`id` tinyint unsigned NOT NULL,
	`retry_interval_sec` int NOT NULL,
	`max_attempts` int NOT NULL,
	`notes_max_bytes` int NOT NULL,
	`fragment_size_bytes` int NOT NULL,
	`max_downlink_backoff_ms` int NOT NULL,
	`reassembly_timeout_sec` int NOT NULL,
	`poll_interval_sec` int NOT NULL,
	`max_volume_tenths` int NOT NULL,
	CONSTRAINT `cfg_tickets_id` PRIMARY KEY(`id`),
	CONSTRAINT `ck_cfg_tickets_singleton` CHECK(`id` = 1)
);
--> statement-breakpoint
CREATE TABLE `cfg_transport` (
	`id` tinyint unsigned NOT NULL,
	`reachability_timeout_ms` int NOT NULL,
	`internet_send_timeout_ms` int NOT NULL,
	`backend_base_url` varchar(255) NOT NULL,
	`auto_resend_outbox` boolean NOT NULL,
	CONSTRAINT `cfg_transport_id` PRIMARY KEY(`id`),
	CONSTRAINT `ck_cfg_transport_singleton` CHECK(`id` = 1)
);
--> statement-breakpoint
CREATE TABLE `cfg_vehicle_classes` (
	`name` varchar(32) NOT NULL,
	`kind` enum('DUMP','READY_MIX') NOT NULL,
	`nominal_tenths` int NOT NULL,
	`min_tenths` int,
	`max_tenths` int,
	CONSTRAINT `cfg_vehicle_classes_name` PRIMARY KEY(`name`)
);
--> statement-breakpoint
ALTER TABLE `admin_sessions` ADD CONSTRAINT `admin_sessions_account_id_admin_accounts_id_fk` FOREIGN KEY (`account_id`) REFERENCES `admin_accounts`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `ix_admin_sessions_account` ON `admin_sessions` (`account_id`);--> statement-breakpoint
CREATE INDEX `ix_admin_sessions_last_seen` ON `admin_sessions` (`last_seen_at`);--> statement-breakpoint
CREATE INDEX `ix_admin_sessions_abs_expiry` ON `admin_sessions` (`absolute_expires_at`);--> statement-breakpoint
CREATE INDEX `ix_cfg_audit_version` ON `cfg_audit` (`version`);--> statement-breakpoint
CREATE INDEX `ix_cfg_audit_part_key` ON `cfg_audit` (`part`,`entity_key`);--> statement-breakpoint
CREATE INDEX `ix_cfg_audit_at` ON `cfg_audit` (`at`);--> statement-breakpoint
CREATE INDEX `ix_cfg_audit_actor` ON `cfg_audit` (`actor_name`);--> statement-breakpoint
CREATE INDEX `ix_cfg_call_signs_class` ON `cfg_call_signs` (`vehicle_class`);