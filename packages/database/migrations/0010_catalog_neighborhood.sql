CREATE TABLE "catalog_neighborhood" (
	"id" text PRIMARY KEY NOT NULL,
	"city_id" text NOT NULL,
	"label" text NOT NULL,
	"search_key" text NOT NULL,
	"retired_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "catalog_neighborhood" ADD CONSTRAINT "catalog_neighborhood_city_id_catalog_city_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."catalog_city"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_neighborhood_city_id_id" ON "catalog_neighborhood" USING btree ("city_id","id");