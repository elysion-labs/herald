CREATE TABLE `assistant_settings_changes` (
	`id` text PRIMARY KEY,
	`conversation_id` text NOT NULL,
	`changes` text NOT NULL,
	`undone` integer DEFAULT false NOT NULL,
	CONSTRAINT `fk_assistant_settings_changes_conversation_id_conversations_id_fk` FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `assistant_settings_changes_conversation` ON `assistant_settings_changes` (`conversation_id`);