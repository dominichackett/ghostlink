INSERT IGNORE INTO `cfg_meta` (`key`, `int_value`, `updated_at`) VALUES ('haul_unit_cutover_at', UNIX_TIMESTAMP(), UTC_TIMESTAMP(3));
--> statement-breakpoint
INSERT INTO `event_log` (`kind`, `detail`, `at`) SELECT 'HAUL_UNIT_CUTOVER', JSON_OBJECT('cutoverAt', (SELECT `int_value` FROM `cfg_meta` WHERE `key` = 'haul_unit_cutover_at'), 'inventoryNonZeroRows', (SELECT COUNT(*) FROM `inventory` WHERE `level_tenths` <> 0), 'tonnageLogRows', (SELECT COUNT(*) FROM `tonnage_log`)), UTC_TIMESTAMP(3) FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `event_log` WHERE `kind` = 'HAUL_UNIT_CUTOVER');
