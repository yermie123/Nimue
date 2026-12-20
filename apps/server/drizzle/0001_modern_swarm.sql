DROP INDEX "categories_user_name_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "categories_user_name_idx" ON "categories" USING btree ("user_id","name") WHERE "categories"."deleted_at" IS NULL;