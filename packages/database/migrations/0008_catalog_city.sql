CREATE TABLE "catalog_city" (
	"id" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"search_key" text NOT NULL,
	"neighborhoods_reviewed" boolean DEFAULT false NOT NULL,
	"retired_at" timestamp with time zone
);
--> statement-breakpoint
-- Iran city-proper population, census of 24 September 2016, UN Demographic Yearbook 2025, Table 8.
-- https://unstats.un.org/unsd/demographic-social/products/dyb/documents/DYB2025/table08.pdf#page=40
INSERT INTO "catalog_city" ("id", "label", "search_key") VALUES
  ('ir-tehran', 'تهران', 'تهران'),
  ('ir-mashhad', 'مشهد', 'مشهد'),
  ('ir-isfahan', 'اصفهان', 'اصفهان'),
  ('ir-karaj', 'کرج', 'کرج'),
  ('ir-shiraz', 'شیراز', 'شیراز');
