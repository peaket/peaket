{# 분석 도우미 전용 뷰 공통(docs/features/analytics.md §8.6.3, F-04-32). 뷰의 칸 설명은 models/metrics/assistant/_schema.yml이다 #}

{# 회차의 지금 판: 이름표와 마감 단계. 모든 뷰가 이 줄에 붙는다 #}
{% macro assistant_events() -%}
  select e.event_id as event_id, e.run_id as run_id, s.close_stage as close_stage,
         concat(e.production_name, ' ', formatDateTime(e.starts_at, '%Y-%m-%d %H:%i', 'Asia/Seoul')) as event_label
  from (select event_id, run_id, production_name, starts_at from {{ ref('dim_event') }} where {{ current_run() }}) as e
  inner join (select event_id, run_id, close_stage from {{ ref('fct_event_summary') }} where {{ current_run() }}) as s on s.event_id = e.event_id and s.run_id = e.run_id
{%- endmacro %}

{# 등급 이름. 이름 없이 실은 옛 회차는 등급 코드를 보인다(ADR-0670) #}
{% macro assistant_tiers() -%}
  select event_id, run_id, tier_id, tier_rank, price, seat_count, if(tier_name = '', tier_id, tier_name) as tier_name
  from {{ ref('dim_tier') }} where {{ current_run() }}
{%- endmacro %}

{% macro assistant_sections() -%}
  select event_id, run_id, section_id, seat_count, if(section_name = '', section_id, section_name) as section_name
  from {{ ref('dim_section') }} where {{ current_run() }}
{%- endmacro %}

{# 코드를 이름으로. 목록에 없는 코드는 그대로 보이고, 값 검사(accepted_values)가 경고로 알린다 #}
{% macro named(col, words) -%}
  transform(toString({{ col }}), ['{{ words.keys() | join("', '") }}'], ['{{ words.values() | join("', '") }}'], toString({{ col }}))
{%- endmacro %}

{# 오픈 60분부터는 10분이 한 줄이다(macros/gold.sql open_minute) #}
{% macro minute_width(col) -%}
  toUInt8(if({{ col }} < 60, 1, 10))
{%- endmacro %}

{# 사람에 대한 판단의 수가 1~4면 값을 비운다(analytics §8.6.3·§11 '작은 칸 합치기'와 같은 문턱) #}
{% macro hide_small(value) -%}
  if({{ value }} between 1 and {{ var('small_cell_min') }} - 1, NULL, CAST({{ value }} AS Nullable(UInt64)))
{%- endmacro %}

{# 화면에 보이는 이름. ops-svc 리포트 글(report-section-markdown.ts)과 같은 말을 쓴다 #}
{% macro assistant_words(kind) -%}
  {%- set words = {
    'pg': {'TOSS': '토스페이먼츠', 'PORTONE': '포트원', 'SIMULATOR': '결제사 시뮬레이터', '': '결제사 없음'},
    'pay_method': {'CARD': '카드', 'EASY_PAY': '간편결제', 'TRANSFER': '계좌이체', 'OTHER': '기타', '': '모름'},
    'payment_result': {'APPROVED': '승인', 'FAILED': '실패', 'UNKNOWN': '결과 모름', 'AWAITING_DEPOSIT': '입금 대기'},
    'failure': {'CARD_DECLINED': '카드사 거절', 'USER_ABORTED': '결제창을 닫음', 'VALIDATION': '금액 확인 실패', 'EXPIRED': '승인 시간 지남', 'PG_ERROR': '결제사 오류', 'THROTTLED': '결제사 한도 초과', 'DEPOSIT_CANCELED': '입금 취소', '': '실패 아님'},
    'refund_route': {'SELF': '본인 취소', 'EVENT_CANCELLATION': '회차 취소', 'EXCEPTION': '예외 환불', 'COMPENSATED': '발권하지 못해 돌려줌', 'BOX_OFFICE': '매표소 취소'},
    'stage': {'ENTERED': '대기열 진입', 'ADMITTED': '입장', 'FIRST_HOLD': '첫 좌석 잡기', 'PAYMENT_ACCEPTED': '결제 접수', 'APPROVED': '결제 승인', 'ISSUED': '발권'},
    'size': {'LARGE': '대형', 'MEDIUM': '중형', 'SMALL': '소형', '': '모름'},
    'assignment': {'PICK': '직접 고르기', 'AUTO': '자동 배정', '': '모름'},
    'close_stage': {'R0': '잠정(R0)', 'R1': '확정(R1)', 'R2': '확정(R2)', 'R3': '최종(R3)'},
    'baseline': {'NONE': '기준선 없음', 'RANGE': '범위(근거 약함)', 'IQR': '중앙값과 사분위'},
    'metric_dim': {
      '': '전체', 'first_hold': '첫 좌석 잡기', 'payment_accepted': '결제 접수', 'approved': '결제 승인', 'issued': '발권', 'admitted': '입장',
      'entries': '대기열 진입', 'admissions': '입장', 'first': '첫 시도', 'PICK': '직접 고르기', 'median': '예측 중앙값 대비', 'upper': '예측 상단 대비', 'over_upper': '예측 상단을 넘었는지',
      'FIRST': '원한 등급, 붙은 자리', 'FIRST_SPLIT': '원한 등급, 떨어진 자리', 'SECOND': '다음 등급, 붙은 자리', 'SECOND_SPLIT': '다음 등급, 떨어진 자리', 'MANUAL_REQUIRED': '직접 고르기로 넘어감',
      'CARD_DECLINED': '카드사 거절', 'USER_ABORTED': '결제창을 닫음', 'VALIDATION': '금액 확인 실패', 'EXPIRED': '승인 시간 지남', 'PG_ERROR': '결제사 오류', 'THROTTLED': '결제사 한도 초과', 'DEPOSIT_CANCELED': '입금 취소',
      'TOSS': '토스페이먼츠', 'PORTONE': '포트원', 'SIMULATOR': '결제사 시뮬레이터',
      'SELF': '본인 취소', 'EVENT_CANCELLATION': '회차 취소', 'EXCEPTION': '예외 환불', 'COMPENSATED': '발권하지 못해 돌려줌', 'BOX_OFFICE': '매표소 취소',
      'ADMISSION_TARGET': '동시 예매 인원', 'ADMISSION_PAUSE': '대기열 들여보내기 멈춤', 'KILL_SWITCH': '판매 일시정지', 'BLOCK_ASN_IP': '대역 차단', 'BOT_LEVEL': '봇 판정 강도', 'DEGRADED_MODE': '장애 대응 전환',
      'LOBBY_BANNER': '대기실 공지', 'LOG_LEVEL': '로그 레벨', 'FEATURE_OFF': '비핵심 기능 끄기', 'TAKEDOWN': '게시물 노출 차단', 'AUTOMATION_STOP': '자동화 정지', 'PG_ASSIGN': '결제사 지정',
      'EVENT_CANCEL': '회차 취소·일괄 환불', 'EVENT_REFUND_PAUSE': '일괄 환불 멈춤', 'EVENT_REFUND_RESUME': '일괄 환불 재개', 'SCALE_CHANGE': '회차 규모 올리기', 'SALE_STOP': '판매 중지', 'SALE_RESUME': '판매 재개'
    }
  } -%}
  {{ return(words[kind]) }}
{%- endmacro %}
