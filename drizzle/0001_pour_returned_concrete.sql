CREATE TABLE `pour_records` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`ticket_id` bigint unsigned NOT NULL,
	`ticket_revision` tinyint unsigned NOT NULL,
	`call_sign` varchar(8) NOT NULL,
	`ordered_tenths` int unsigned NOT NULL,
	`poured_tenths` int unsigned,
	`returned_tenths` int unsigned,
	`reason_code` tinyint unsigned,
	`signee_name` varchar(32),
	`arrived_at` datetime(3),
	`pour_started_at` datetime(3),
	`pour_complete_at` datetime(3),
	`returned_at` datetime(3),
	`return_plant_code` varchar(16),
	`on_site_wait_sec` int unsigned,
	`pour_duration_sec` int unsigned,
	`channel` enum('RADIO','INTERNET'),
	`corrected` boolean NOT NULL DEFAULT false,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `pour_records_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_pour_ticket` UNIQUE(`ticket_id`)
);
--> statement-breakpoint
CREATE TABLE `returned_concrete` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`ticket_id` bigint unsigned NOT NULL,
	`plant_code` varchar(16) NOT NULL,
	`volume_tenths` int unsigned NOT NULL,
	`reason_code` tinyint unsigned NOT NULL,
	`returned_at` datetime(3) NOT NULL,
	`disposition` enum('PENDING','REUSED','WASTED','CREDITED') NOT NULL DEFAULT 'PENDING',
	`disposition_by` varchar(64),
	`disposition_at` datetime(3),
	CONSTRAINT `returned_concrete_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_returned_ticket` UNIQUE(`ticket_id`)
);
--> statement-breakpoint
CREATE TABLE `volume_audit` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`correction_id` char(36),
	`ticket_id` bigint unsigned NOT NULL,
	`actor_kind` enum('DISPATCHER','DRIVER') NOT NULL,
	`actor` varchar(64) NOT NULL,
	`at` datetime(3) NOT NULL,
	`old_poured_tenths` int unsigned,
	`old_returned_tenths` int unsigned,
	`old_reason_code` tinyint unsigned,
	`new_poured_tenths` int unsigned NOT NULL,
	`new_returned_tenths` int unsigned NOT NULL,
	`new_reason_code` tinyint unsigned NOT NULL,
	`result_snapshot` json,
	CONSTRAINT `volume_audit_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_volume_correction_id` UNIQUE(`correction_id`)
);
--> statement-breakpoint
ALTER TABLE `alerts` MODIFY COLUMN `type` enum('LOW_STOCK','HYDRATION_WARNING','HYDRATION_EXPIRY','TONNAGE_REVIEW','VOLUME_REVIEW') NOT NULL;--> statement-breakpoint
ALTER TABLE `demurrage_events` MODIFY COLUMN `frame_id` varchar(32);--> statement-breakpoint
ALTER TABLE `alerts` ADD `ticket_id` bigint unsigned;--> statement-breakpoint
ALTER TABLE `alerts` ADD `detail` json;--> statement-breakpoint
ALTER TABLE `demurrage_events` ADD `kind` enum('LOADING','SITE') DEFAULT 'LOADING' NOT NULL;--> statement-breakpoint
ALTER TABLE `demurrage_events` ADD `ticket_id` bigint unsigned;--> statement-breakpoint
ALTER TABLE `demurrage_events` ADD `updated_at` datetime(3);--> statement-breakpoint
ALTER TABLE `tickets` ADD `batching_plant` enum('CONCRETE_PLANT_1','CONCRETE_PLANT_2','CONCRETE_PLANT_3','CONCRETE_PLANT_4','CONCRETE_PLANT_5');--> statement-breakpoint
ALTER TABLE `demurrage_events` ADD CONSTRAINT `uq_demurrage_ticket_id` UNIQUE(`ticket_id`);--> statement-breakpoint
CREATE INDEX `ix_pour_complete` ON `pour_records` (`pour_complete_at`);--> statement-breakpoint
CREATE INDEX `ix_pour_call` ON `pour_records` (`call_sign`,`pour_complete_at`);--> statement-breakpoint
CREATE INDEX `ix_returned_disp` ON `returned_concrete` (`disposition`,`returned_at`);--> statement-breakpoint
CREATE INDEX `ix_returned_plant` ON `returned_concrete` (`plant_code`,`returned_at`);--> statement-breakpoint
CREATE INDEX `ix_volume_audit_ticket` ON `volume_audit` (`ticket_id`,`at`);--> statement-breakpoint
CREATE INDEX `ix_alerts_ticket` ON `alerts` (`ticket_id`);