-- 회차 취소 알림 템플릿의 종류 이름을 core-svc 발송기가 쓰는 이름으로 맞춘다(SCR-073, ADR-0660 결정 2, docs/data.md notification_template).
-- 옛 이름(EVENT_CANCELLED)으로는 사용 중으로 바꿔도 발송기가 찾지 못한다. 판마다 한 줄이라 행이 많아야 수십 개다.
-- 옛 판의 ops-svc가 함께 도는 동안 이 종류의 검토·제출·활성은 '코드에 없는 판'으로 막힌다. 발송에는 쓰이지 않는다.
UPDATE notification_template
   SET kind = 'EVENT_CANCELLATION_CONFIRMED',
       template_code = 'PEAKET_EVENT_CANCELLATION_CONFIRMED_' || upper(locale) || '_V' || version
 WHERE kind = 'EVENT_CANCELLED';
