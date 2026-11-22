CREATE TABLE `correction_ids` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`correction_id` char(36) NOT NULL,
	`kind` enum('TONNAGE','VOLUME') NOT NULL,
	`target_id` bigint unsigned NOT NULL,
	`result_snapshot` json NOT NULL,
	`recorded_at` datetime(3) NOT NULL,
	CONSTRAINT `correction_ids_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_correction_ids_id` UNIQUE(`correction_id`)
);
