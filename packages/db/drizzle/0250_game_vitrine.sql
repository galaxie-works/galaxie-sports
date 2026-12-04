ALTER TABLE "game"."cosmetic_equip" ADD COLUMN "showcase" text[];--> statement-breakpoint
ALTER TABLE "game"."cosmetic_equip" ADD CONSTRAINT "cosmetic_equip_showcase" CHECK ("game"."cosmetic_equip"."showcase" is null or (cardinality("game"."cosmetic_equip"."showcase") <= 9
        and array_position("game"."cosmetic_equip"."showcase", null) is null));