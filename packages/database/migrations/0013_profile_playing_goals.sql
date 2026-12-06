ALTER TABLE "player_profile" ADD COLUMN "playing_goals" text[];--> statement-breakpoint
ALTER TABLE "player_profile" ADD CONSTRAINT "player_profile_playing_goals" CHECK (cardinality("player_profile"."playing_goals") BETWEEN 1 AND 4 AND
          "player_profile"."playing_goals" <@ ARRAY['friendly_practice', 'technique_practice', 'singles', 'doubles']::text[]);