-- 탈퇴 회원 문의의 제목과 팬이 쓴 글을 보존 전용 표로 옮긴다(docs/data.md §6, 개인정보 보호법 제21조 제3항, ADR-0551·0555).
-- 기한과 보전 표시는 원래 문의 행(purge_at·retention_hold)이 정한다. 그 행을 지우면 여기도 함께 지워진다.
CREATE TABLE "retention"."inquiry_text" (
	"inquiry_id" uuid PRIMARY KEY NOT NULL REFERENCES "inquiry" ("id") ON DELETE CASCADE,
	"title" text NOT NULL,
	"messages" jsonb NOT NULL,
	"moved_at" timestamp with time zone NOT NULL,
	"delete_at" timestamp with time zone NOT NULL,
	CONSTRAINT "inquiry_text_messages_check" CHECK (jsonb_typeof("messages") = 'array')
);
--> statement-breakpoint
GRANT SELECT ON "retention"."inquiry_text" TO "core_retention_reader";
--> statement-breakpoint
GRANT SELECT ("inquiry_id"), INSERT ON "retention"."inquiry_text" TO "core_app";
--> statement-breakpoint
-- 문의 기록은 덧붙이기만 한다. 옮긴 뒤 정해 둔 글로 바꾸는 것 하나만 열고, 다른 값으로 고치는 것은 표가 막는다
GRANT UPDATE ("body") ON "inquiry_message" TO "core_app";
--> statement-breakpoint
CREATE FUNCTION "inquiry_message_body_only_separated"() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	IF OLD."author_kind" <> 'FAN' OR NEW."body" <> '분리 보관한 문의 내용입니다'
		OR NOT EXISTS (SELECT 1 FROM "retention"."inquiry_text" t WHERE t."inquiry_id" = OLD."inquiry_id") THEN
		RAISE EXCEPTION '문의 기록은 고치지 못한다' USING ERRCODE = '23514', CONSTRAINT = 'inquiry_message_body_only_separated';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "inquiry_message_body_only_separated" BEFORE UPDATE OF "body" ON "inquiry_message" FOR EACH ROW EXECUTE FUNCTION "inquiry_message_body_only_separated"();
