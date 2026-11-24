-- Hand-edited after drizzle-kit generate, whose version failed on any stored value outside the three: such a value now becomes 'weekly' (NULL stays NULL). The varchar default is dropped before the type change, which cannot cast it, and set again after.
CREATE TYPE "public"."measurement_frequency" AS ENUM('weekly', 'biweekly', 'monthly');--> statement-breakpoint
UPDATE "key_results" SET "measurement_frequency" = 'weekly' WHERE "measurement_frequency" NOT IN ('weekly', 'biweekly', 'monthly');--> statement-breakpoint
ALTER TABLE "key_results" ALTER COLUMN "measurement_frequency" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "key_results" ALTER COLUMN "measurement_frequency" SET DATA TYPE "public"."measurement_frequency" USING "measurement_frequency"::"public"."measurement_frequency";--> statement-breakpoint
ALTER TABLE "key_results" ALTER COLUMN "measurement_frequency" SET DEFAULT 'weekly'::"public"."measurement_frequency";
