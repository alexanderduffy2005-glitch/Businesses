CREATE TYPE "public"."call_status" AS ENUM('in_progress', 'ended');--> statement-breakpoint
CREATE TYPE "public"."summary_status" AS ENUM('none', 'pending', 'done', 'failed');--> statement-breakpoint
ALTER TABLE "calls" ALTER COLUMN "outcome" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "caller_answers" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "voice_id" text;--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "caller_questions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "provider_call_id" text;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "to_number" text;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "status" "call_status" DEFAULT 'ended' NOT NULL;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "ended_reason" text;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "actions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "job_sheet" jsonb;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "summary_status" "summary_status" DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "summary_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_phone_number_unique" UNIQUE("phone_number");--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_provider_call_id_unique" UNIQUE("provider_call_id");