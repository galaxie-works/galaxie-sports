CREATE TABLE "ops"."embed_script_version" (
	"version" text PRIMARY KEY NOT NULL,
	"script" text NOT NULL,
	"integrity" text NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL
);
