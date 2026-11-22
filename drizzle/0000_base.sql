CREATE TABLE `alerts` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`type` enum('LOW_STOCK','HYDRATION_WARNING','HYDRATION_EXPIRY','TONNAGE_REVIEW') NOT NULL,
	`status` enum('ACTIVE','ACKNOWLEDGED','RESOLVED') NOT NULL,
	`call_sign` varchar(8),
	`plant_code` varchar(32),
	`aggregate` enum('QUARTZITE','LIMESTONE'),
	`level_tenths` int,
	`threshold_tenths` int,
	`remaining_seconds` int,
	`frame_id` varchar(32),
	`tonnage_log_id` bigint unsigned,
	`created_at` datetime(3) NOT NULL,
	`acknowledged_at` datetime(3),
	`acknowledged_by` varchar(64),
	CONSTRAINT `alerts_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_alerts_type_frame` UNIQUE(`type`,`frame_id`)
);
--> statement-breakpoint
CREATE TABLE `demurrage_events` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`frame_id` varchar(32) NOT NULL,
	`call_sign` varchar(8) NOT NULL,
	`loading_site` varchar(64) NOT NULL,
	`free_minutes` int unsigned NOT NULL,
	`wait_seconds` int unsigned NOT NULL,
	`excess_minutes` int unsigned NOT NULL,
	`charge_cents` bigint unsigned NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `demurrage_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_demurrage_frame_id` UNIQUE(`frame_id`)
);
--> statement-breakpoint
CREATE TABLE `event_log` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`kind` varchar(32) NOT NULL,
	`detail` json,
	`at` datetime(3) NOT NULL,
	CONSTRAINT `event_log_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `frames` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`frame_id` varchar(32) NOT NULL,
	`call_sign` varchar(8) NOT NULL,
	`status` tinyint unsigned NOT NULL,
	`source_code` smallint unsigned NOT NULL,
	`dest_code` smallint unsigned NOT NULL,
	`lat` double NOT NULL,
	`lon` double NOT NULL,
	`seq` smallint unsigned NOT NULL,
	`frame_ts` datetime(3) NOT NULL,
	`channel` enum('RADIO','INTERNET') NOT NULL,
	`received_at` datetime(3) NOT NULL,
	`net_tonnage_tenths` int unsigned,
	`scale_ticket` varchar(16),
	`tonnage_in_bounds` boolean,
	`payload` varbinary(255),
	`raw` varbinary(286) NOT NULL,
	`dup_count` int unsigned NOT NULL DEFAULT 0,
	CONSTRAINT `frames_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_frames_frame_id` UNIQUE(`frame_id`)
);
--> statement-breakpoint
CREATE TABLE `hydration_timers` (
	`call_sign` varchar(8) NOT NULL,
	`started_at` datetime(3) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`warn_at` datetime(3) NOT NULL,
	`ticket_id` bigint unsigned,
	`warning_emitted` boolean NOT NULL DEFAULT false,
	`state` enum('ACTIVE','CANCELLED','EXPIRED') NOT NULL,
	CONSTRAINT `hydration_timers_call_sign` PRIMARY KEY(`call_sign`)
);
--> statement-breakpoint
CREATE TABLE `inventory` (
	`plant_code` varchar(32) NOT NULL,
	`aggregate` enum('QUARTZITE','LIMESTONE') NOT NULL,
	`level_tenths` int NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `inventory_plant_code_aggregate_pk` PRIMARY KEY(`plant_code`,`aggregate`)
);
--> statement-breakpoint
CREATE TABLE `positions` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`frame_id` varchar(32) NOT NULL,
	`call_sign` varchar(8) NOT NULL,
	`lat` double NOT NULL,
	`lon` double NOT NULL,
	`speed_kmh` smallint unsigned NOT NULL,
	`heading_deg` smallint unsigned NOT NULL,
	`last_status` tinyint unsigned NOT NULL,
	`source_code` smallint unsigned NOT NULL,
	`dest_code` smallint unsigned NOT NULL,
	`frame_ts` datetime(3) NOT NULL,
	`channel` enum('RADIO','INTERNET') NOT NULL,
	`received_at` datetime(3) NOT NULL,
	`dup_count` int unsigned NOT NULL DEFAULT 0,
	CONSTRAINT `positions_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_positions_frame_id` UNIQUE(`frame_id`)
);
--> statement-breakpoint
CREATE TABLE `ticket_deliveries` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`ticket_id` bigint unsigned NOT NULL,
	`revision` tinyint unsigned NOT NULL,
	`attempt_no` tinyint unsigned NOT NULL,
	`transport` enum('INTERNET','VHF') NOT NULL,
	`started_at` datetime(3) NOT NULL,
	`ended_at` datetime(3),
	`result` enum('PUSHED','TX_PENDING','SENT','FAILED_NO_STATION','FAILED_TX','TIMEOUT') NOT NULL,
	CONSTRAINT `ticket_deliveries_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `ticket_downlink_counters` (
	`call_sign` varchar(8) NOT NULL,
	`next_seq` smallint unsigned NOT NULL,
	CONSTRAINT `ticket_downlink_counters_call_sign` PRIMARY KEY(`call_sign`)
);
--> statement-breakpoint
CREATE TABLE `tickets` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`ticket_id` bigint unsigned NOT NULL,
	`revision` tinyint unsigned NOT NULL,
	`action` enum('ISSUE','CANCEL') NOT NULL,
	`call_sign` varchar(8) NOT NULL,
	`customer` varchar(64) NOT NULL,
	`job_site` varchar(64) NOT NULL,
	`site_lat` double NOT NULL,
	`site_lon` double NOT NULL,
	`mix_design` varchar(16) NOT NULL,
	`volume_tenths` smallint unsigned NOT NULL,
	`batch_time` datetime(3) NOT NULL,
	`notes` varchar(255) NOT NULL DEFAULT '',
	`ticket_status` enum('CREATED','SENT','ACKNOWLEDGED','ARRIVED_POURING','COMPLETED','CANCELLED') NOT NULL,
	`delivery_state` enum('PENDING','DELIVERED','UNDELIVERED') NOT NULL,
	`attempt_count` tinyint unsigned NOT NULL DEFAULT 0,
	`next_retry_at` datetime(3),
	`acked_at` datetime(3),
	`ack_channel` enum('RADIO','INTERNET'),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `tickets_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_ticket_rev` UNIQUE(`ticket_id`,`revision`)
);
--> statement-breakpoint
CREATE TABLE `tonnage_corrections` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`correction_id` char(36) NOT NULL,
	`tonnage_log_id` bigint unsigned NOT NULL,
	`dispatcher` varchar(64) NOT NULL,
	`corrected_at` datetime(3) NOT NULL,
	`old_tenths` int unsigned NOT NULL,
	`new_tenths` int unsigned NOT NULL,
	`result_snapshot` json NOT NULL,
	CONSTRAINT `tonnage_corrections_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_corr_id` UNIQUE(`correction_id`)
);
--> statement-breakpoint
CREATE TABLE `tonnage_log` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`dump_frame_id` varchar(32) NOT NULL,
	`loaded_frame_id` varchar(32),
	`call_sign` varchar(8) NOT NULL,
	`source_code` smallint unsigned NOT NULL,
	`dest_code` smallint unsigned NOT NULL,
	`aggregate` enum('QUARTZITE','LIMESTONE') NOT NULL,
	`tonnage_tenths` int unsigned NOT NULL,
	`tonnage_source` enum('ENTERED','ESTIMATED') NOT NULL,
	`scale_ticket` varchar(16),
	`lat` double NOT NULL,
	`lon` double NOT NULL,
	`ts` datetime(3) NOT NULL,
	`corrected` boolean NOT NULL DEFAULT false,
	CONSTRAINT `tonnage_log_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_tonnage_dump_frame` UNIQUE(`dump_frame_id`)
);
--> statement-breakpoint
CREATE TABLE `trucks` (
	`call_sign` varchar(8) NOT NULL,
	`vehicle_class` varchar(32) NOT NULL,
	`last_status` tinyint unsigned,
	`last_status_ts` datetime(3),
	`last_frame_ts` datetime(3),
	`last_seen_at` datetime(3),
	`last_lat` double,
	`last_lon` double,
	`last_position_ts` datetime(3),
	`open_loaded_frame_id` varchar(32),
	`loaded_at` datetime(3),
	`loading_site` varchar(32),
	CONSTRAINT `trucks_call_sign` PRIMARY KEY(`call_sign`)
);
--> statement-breakpoint
CREATE INDEX `ix_alerts_type_status` ON `alerts` (`type`,`status`);--> statement-breakpoint
CREATE INDEX `ix_event_log_at` ON `event_log` (`at`);--> statement-breakpoint
CREATE INDEX `ix_frames_call_ts` ON `frames` (`call_sign`,`frame_ts`);--> statement-breakpoint
CREATE INDEX `ix_frames_ts` ON `frames` (`frame_ts`);--> statement-breakpoint
CREATE INDEX `ix_hydration_state_exp` ON `hydration_timers` (`state`,`expires_at`);--> statement-breakpoint
CREATE INDEX `ix_positions_call_ts` ON `positions` (`call_sign`,`frame_ts`);--> statement-breakpoint
CREATE INDEX `ix_positions_ts` ON `positions` (`frame_ts`);--> statement-breakpoint
CREATE INDEX `ix_deliv_ticket` ON `ticket_deliveries` (`ticket_id`,`revision`,`attempt_no`);--> statement-breakpoint
CREATE INDEX `ix_tickets_call` ON `tickets` (`call_sign`,`delivery_state`);--> statement-breakpoint
CREATE INDEX `ix_tickets_retry` ON `tickets` (`next_retry_at`);--> statement-breakpoint
CREATE INDEX `ix_corr_entry` ON `tonnage_corrections` (`tonnage_log_id`,`corrected_at`);--> statement-breakpoint
CREATE INDEX `ix_tonnage_ts` ON `tonnage_log` (`ts`);