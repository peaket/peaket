ALTER TABLE "notification_subscription" ADD COLUMN "channels" text[] DEFAULT ARRAY['WEB_PUSH', 'INBOX']::text[] NOT NULL;
--> statement-breakpoint
ALTER TABLE "notification_subscription" ADD CONSTRAINT "notification_subscription_channels_check" CHECK ("notification_subscription"."channels" <@ ARRAY['WEB_PUSH', 'INBOX', 'PHONE']::text[]) NOT VALID;
--> statement-breakpoint
ALTER TABLE "notification_subscription" VALIDATE CONSTRAINT "notification_subscription_channels_check";
