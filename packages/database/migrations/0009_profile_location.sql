ALTER TABLE "player_profile" ALTER COLUMN "display_name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "player_profile" ADD COLUMN "city_id" text;--> statement-breakpoint
ALTER TABLE "player_profile" ADD COLUMN "city_label" text;--> statement-breakpoint
ALTER TABLE "player_profile" ADD COLUMN "neighborhood_id" text;--> statement-breakpoint
ALTER TABLE "player_profile" ADD COLUMN "neighborhood_label" text;--> statement-breakpoint
ALTER TABLE "player_profile" ADD CONSTRAINT "player_profile_location_labels" CHECK (("player_profile"."city_id" IS NULL) = ("player_profile"."city_label" IS NULL) AND
          ("player_profile"."neighborhood_id" IS NULL) = ("player_profile"."neighborhood_label" IS NULL) AND
          ("player_profile"."neighborhood_id" IS NULL OR "player_profile"."city_id" IS NOT NULL));