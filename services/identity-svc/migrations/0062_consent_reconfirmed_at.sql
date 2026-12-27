-- 광고성 정보 수신 동의를 마지막으로 확인한 때(정보통신망법 §50⑧ 2년마다 확인, ADR-0621). 기본값 없는 null 칸이라 표를 다시 쓰지 않는다.
ALTER TABLE "consent" ADD COLUMN "reconfirmed_at" timestamp with time zone;
