ALTER TABLE "player_profile" ADD COLUMN "preferred_venues" jsonb;--> statement-breakpoint
ALTER TABLE "player_profile" ADD CONSTRAINT "player_profile_preferred_venues_city" CHECK ("player_profile"."preferred_venues" IS NULL OR (
          jsonb_typeof("player_profile"."preferred_venues") = 'array' AND (
            "player_profile"."city_id" IS NULL OR NOT jsonb_path_exists(
              "player_profile"."preferred_venues", '$[*] ? (@.city.id != $city)', jsonb_build_object('city', "player_profile"."city_id")
            )
          )
        ));