CREATE TABLE "profile_photo_asset" (
	"id" uuid PRIMARY KEY NOT NULL,
	"cleanup_at" timestamp with time zone DEFAULT now() + interval '24 hours'
);
--> statement-breakpoint
CREATE TABLE "profile_photo_operation" (
	"user_id" text NOT NULL,
	"id" uuid NOT NULL,
	"digest" text NOT NULL,
	"result_photo_id" uuid,
	"expires_at" timestamp with time zone DEFAULT now() + interval '24 hours' NOT NULL,
	CONSTRAINT "profile_photo_operation_user_id_id_pk" PRIMARY KEY("user_id","id")
);
--> statement-breakpoint
ALTER TABLE "player_profile" ADD COLUMN "photo_id" uuid;--> statement-breakpoint
ALTER TABLE "profile_photo_operation" ADD CONSTRAINT "profile_photo_operation_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "profile_photo_due" ON "profile_photo_asset" USING btree ("cleanup_at") WHERE "profile_photo_asset"."cleanup_at" is not null;--> statement-breakpoint
CREATE INDEX "profile_photo_operation_expiry" ON "profile_photo_operation" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "player_profile" ADD CONSTRAINT "player_profile_photo_id_profile_photo_asset_id_fk" FOREIGN KEY ("photo_id") REFERENCES "public"."profile_photo_asset"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_profile" ADD CONSTRAINT "player_profile_photo_id_unique" UNIQUE("photo_id");
--> statement-breakpoint
CREATE FUNCTION retire_detached_profile_photo() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  UPDATE profile_photo_asset SET cleanup_at = clock_timestamp() WHERE id = OLD.photo_id;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER retire_detached_profile_photo
AFTER DELETE ON player_profile
FOR EACH ROW WHEN (OLD.photo_id IS NOT NULL)
EXECUTE FUNCTION retire_detached_profile_photo();
