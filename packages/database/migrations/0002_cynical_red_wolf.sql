CREATE TABLE "auth_logout_binding" (
	"installation_id" text NOT NULL,
	"session_id" text NOT NULL,
	"user_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "auth_logout_binding_target" ON "auth_logout_binding" USING btree ("session_id","installation_id");