ALTER TYPE "public"."drift_signal_type" ADD VALUE 'source_conflict';--> statement-breakpoint
DROP INDEX "drift_findings_kr_period_unique_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "drift_findings_kr_type_period_unique_idx" ON "drift_findings" USING btree ("workspace_id","key_result_id","signal_type","period_start") WHERE "drift_findings"."key_result_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "ws_signals_series_observed_idx" ON "workspace_signals" USING btree ("workspace_id","source","signal_key","dimensions_hash","observed_at");