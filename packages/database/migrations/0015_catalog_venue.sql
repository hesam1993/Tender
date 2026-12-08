CREATE TABLE "catalog_venue" (
	"id" text PRIMARY KEY NOT NULL,
	"city_id" text NOT NULL,
	"neighborhood_id" text,
	"label" text NOT NULL,
	"search_key" text NOT NULL,
	"retired_at" timestamp with time zone,
	CONSTRAINT "catalog_venue_id_format" CHECK ("catalog_venue"."id" COLLATE "C" ~ '^[a-z][a-z0-9-]{0,62}[a-z0-9]$'),
	CONSTRAINT "catalog_venue_label_present" CHECK ("catalog_venue"."label" ~ '[^[:space:]]'),
	CONSTRAINT "catalog_venue_search_key_present" CHECK ("catalog_venue"."search_key" <> '')
);
--> statement-breakpoint
DROP INDEX "catalog_neighborhood_city_id_id";--> statement-breakpoint
CREATE UNIQUE INDEX "catalog_neighborhood_city_id_id" ON "catalog_neighborhood" USING btree ("city_id","id");--> statement-breakpoint
ALTER TABLE "catalog_venue" ADD CONSTRAINT "catalog_venue_city_id_catalog_city_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."catalog_city"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_venue" ADD CONSTRAINT "catalog_venue_city_neighborhood_fk" FOREIGN KEY ("city_id","neighborhood_id") REFERENCES "public"."catalog_neighborhood"("city_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_venue_city_neighborhood_idx" ON "catalog_venue" USING btree ("city_id","neighborhood_id");--> statement-breakpoint
CREATE INDEX "catalog_venue_active_city_cursor_idx" ON "catalog_venue" USING btree ("city_id","id" COLLATE "C") WHERE "catalog_venue"."retired_at" IS NULL;
