ALTER TABLE "player_profile" ADD COLUMN "weekly_availability" jsonb;--> statement-breakpoint
ALTER TABLE "player_profile" ADD CONSTRAINT "player_profile_weekly_availability" CHECK ("player_profile"."weekly_availability" IS NULL OR (
          jsonb_typeof("player_profile"."weekly_availability") = 'object' AND
          "player_profile"."weekly_availability"->>'timeZone' = 'Asia/Tehran' AND
          jsonb_typeof("player_profile"."weekly_availability"->'windows') = 'array' AND
          ("player_profile"."weekly_availability"->'windows') <@ '["morning", "afternoon", "evening"]'::jsonb AND
          ("player_profile"."weekly_availability"->'windows') <> '[]'::jsonb
        ) IS TRUE);