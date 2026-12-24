ALTER TABLE "events" ADD COLUMN "reminder_messages" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "reminder_messages" jsonb DEFAULT '[]'::jsonb NOT NULL;