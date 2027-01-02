// 만든 파일이다. 고치지 않는다: node tools/ci/assistant-guide.mjs --write
// 원본: data/models/metrics/metrics.yml, data/models/metrics/assistant/_schema.yml, data/assistant/examples.yml
import type { AssistantGuide } from '../domain/guide.js';

export const GUIDE: AssistantGuide = {
  "metrics": [
    {
      "name": "entries",
      "label": "진입 인원",
      "unit": "PERSON",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "대기열에 들어온 사람",
        "대기 인원",
        "몇 명이 몰렸나"
      ],
      "explain": "대기열에 들어온 사람 수. 같은 사람이 여러 번 들어와도 한 번 센다",
      "hasSource": true
    },
    {
      "name": "admissions",
      "label": "입장 인원",
      "unit": "COUNT",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "예매창에 들어간 수",
        "입장 수"
      ],
      "explain": "차례가 와서 예매 화면에 들어간 수",
      "hasSource": true
    },
    {
      "name": "admission_to_purchase_rate",
      "label": "입장 → 구매 전환율",
      "unit": "RATIO",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "입장한 사람 가운데 산 비율",
        "구매 전환율"
      ],
      "explain": "결제가 승인된 주문 나누기 입장",
      "hasSource": true
    },
    {
      "name": "stage_conversion",
      "label": "단계별 전환",
      "unit": "RATIO",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "단계마다 남은 비율",
        "단계별 이탈"
      ],
      "explain": "앞 단계에 대한 비율. 나눔은 첫 좌석 잡기, 결제 접수, 결제 승인, 발권",
      "hasSource": true
    },
    {
      "name": "sold_out_minutes",
      "label": "매진 소요 시간(분)",
      "unit": "MINUTE",
      "period": "판매 시작부터 매진된 때까지",
      "aliases": [
        "매진까지 걸린 시간",
        "몇 분 만에 매진"
      ],
      "explain": "오픈부터 처음 매진된 때까지의 분. 매진되지 않았으면 값이 없다",
      "hasSource": true
    },
    {
      "name": "sold_out_releases",
      "label": "매진 풀림 횟수",
      "unit": "COUNT",
      "period": "판매 시작부터 기준 시각까지",
      "aliases": [
        "매진이 풀린 횟수",
        "취소표로 다시 열린 횟수"
      ],
      "explain": "매진 뒤 다시 살 수 있게 된 횟수",
      "hasSource": true
    },
    {
      "name": "tier_sold_out_gap",
      "label": "등급별 매진 시각 차이",
      "unit": "RATIO",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "등급 사이 매진 차이",
        "싼 등급이 늦게 팔린 정도"
      ],
      "explain": "가장 비싼 등급이 매진된 때에 아래 등급의 팔리지 않은 비율 가운데 가장 큰 값. 등급마다의 매진 시각은 이 지표로 답하지 못한다",
      "hasSource": true
    },
    {
      "name": "sale_rate_60m",
      "label": "비매진 회차 판매율(오픈 60분 뒤)",
      "unit": "RATIO",
      "period": "오픈 뒤 60분",
      "aliases": [
        "오픈 한 시간 판매율",
        "첫 한 시간에 팔린 비율"
      ],
      "explain": "오픈 60분까지 팔린 좌석 나누기 판매 대상 좌석",
      "hasSource": true
    },
    {
      "name": "sale_rate_eve",
      "label": "비매진 회차 판매율(공연 전날)",
      "unit": "RATIO",
      "period": "판매 시작부터 공연 전날까지",
      "aliases": [
        "공연 전날 판매율",
        "최종 판매율"
      ],
      "explain": "공연 전날까지 팔린 좌석(취소와 되돌림을 뺌) 나누기 판매 대상 좌석",
      "hasSource": true
    },
    {
      "name": "hold_conflict_rate",
      "label": "홀드 경합 패배율",
      "unit": "RATIO",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "좌석을 뺏긴 비율",
        "이선좌 비율",
        "다른 사람이 먼저 잡은 비율"
      ],
      "explain": "다른 사람이 먼저 잡아 실패한 좌석 잡기 나누기 모든 좌석 잡기",
      "hasSource": true
    },
    {
      "name": "auto_assignment_share",
      "label": "자동 배정 결과 분포",
      "unit": "RATIO",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "자동 배정 성공률",
        "자동 배정 결과"
      ],
      "explain": "자동 배정으로 자리를 받은 비율. 나눔은 어떤 자리로 배정됐는지",
      "hasSource": true
    },
    {
      "name": "hold_expiry_rate",
      "label": "홀드 만료율",
      "unit": "RATIO",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "잡았다 놓친 좌석 비율",
        "홀드가 만료된 비율"
      ],
      "explain": "시간이 지나 풀린 좌석 나누기 잡은 좌석",
      "hasSource": true
    },
    {
      "name": "payment_failure_share",
      "label": "결제 실패 사유 분포",
      "unit": "RATIO",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "결제가 왜 실패했나",
        "결제 실패 이유"
      ],
      "explain": "결제 실패 까닭마다의 비율",
      "hasSource": true
    },
    {
      "name": "pg_approval_rate",
      "label": "결제사별 승인율",
      "unit": "RATIO",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "결제사별 성공률",
        "토스와 포트원 승인율"
      ],
      "explain": "결제사마다 승인 나누기 승인·실패·결과 모름",
      "hasSource": true
    },
    {
      "name": "pg_latency_p99_ms",
      "label": "결제사별 응답 p99(ms)",
      "unit": "MILLISECOND",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "결제사 응답 시간",
        "결제가 느렸나"
      ],
      "explain": "결제사마다 백 번 가운데 아흔아홉 번이 끝난 시간",
      "hasSource": true
    },
    {
      "name": "bot_order_share_low",
      "label": "봇 점유율 하한(주문·좌석)",
      "unit": "RATIO",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "봇이 산 비율",
        "매크로 구매 비율"
      ],
      "explain": "봇으로 판정된 주문 나누기 승인된 주문. 사람이 확인한 표본이 없으면 값이 없다",
      "hasSource": true
    },
    {
      "name": "bot_traffic_rate",
      "label": "봇 트래픽 비율",
      "unit": "RATIO",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "봇 접속 비율",
        "매크로 접속 비율"
      ],
      "explain": "막거나 추가 검증으로 보낸 접속 나누기 진입 시도",
      "hasSource": true
    },
    {
      "name": "speed_bot_success_rate",
      "label": "정렬 방식별 속도형 봇 성공률",
      "unit": "RATIO",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "빠른 봇이 성공한 비율"
      ],
      "explain": "아직 셀 수 없다",
      "hasSource": false
    },
    {
      "name": "appeal_upheld_rate",
      "label": "이의 제기 인용률",
      "unit": "RATIO",
      "period": "판매 시작부터 기준 시각까지",
      "aliases": [
        "이의가 받아들여진 비율",
        "억울하게 막힌 비율"
      ],
      "explain": "인정된 추가 검증 이의 나누기 결론이 난 이의",
      "hasSource": true
    },
    {
      "name": "limit_exhaust_rate",
      "label": "1인 한도 소진 비율",
      "unit": "RATIO",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "한도까지 산 사람 비율"
      ],
      "explain": "아직 셀 수 없다",
      "hasSource": false
    },
    {
      "name": "wait_error_p90",
      "label": "예상 대기 오차 p90",
      "unit": "MULTIPLE",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "예상 대기 시간이 맞았나",
        "대기 시간 오차"
      ],
      "explain": "실제 대기 시간 나누기 처음 보인 예상 시간. 열 명 가운데 아홉 명이 이 값 안에 든다",
      "hasSource": true
    },
    {
      "name": "turn_no_confirm_rate",
      "label": "차례 뒤 미입장 비율",
      "unit": "RATIO",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "차례를 놓친 비율",
        "차례가 왔는데 들어오지 않은 비율"
      ],
      "explain": "차례가 왔는데 들어오지 않은 수 나누기 차례가 온 수",
      "hasSource": true
    },
    {
      "name": "cs_count",
      "label": "CS 건수",
      "unit": "COUNT",
      "period": "판매 시작부터 기준 시각까지",
      "aliases": [
        "고객 문의 수",
        "민원 수"
      ],
      "explain": "그 회차 때문에 고객센터에 열린 일의 수",
      "hasSource": true
    },
    {
      "name": "web_vitals_p75",
      "label": "체감 성능",
      "unit": "NONE",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "화면이 빨랐나",
        "페이지 속도"
      ],
      "explain": "아직 셀 수 없다",
      "hasSource": false
    },
    {
      "name": "slo_good_rate",
      "label": "여정 SLO",
      "unit": "RATIO",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "서비스 성공률",
        "시스템이 안정적이었나"
      ],
      "explain": "정상으로 처리한 요청의 비율",
      "hasSource": true
    },
    {
      "name": "error_budget_used",
      "label": "에러 버짓 사용",
      "unit": "RATIO",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "남은 오류 예산"
      ],
      "explain": "허용한 실패 가운데 쓴 몫. 1을 넘으면 목표를 놓친 것",
      "hasSource": true
    },
    {
      "name": "invariant_violations",
      "label": "불변식 위반",
      "unit": "COUNT",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "중복 판매가 있었나",
        "이중 결제가 있었나"
      ],
      "explain": "같은 좌석을 두 번 팔거나 두 번 결제한 것처럼 있어서는 안 되는 일의 수",
      "hasSource": true
    },
    {
      "name": "ops_commands",
      "label": "운영 명령·경보",
      "unit": "COUNT",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "운영자가 누른 명령 수",
        "어떤 조치를 했나"
      ],
      "explain": "그 회차에 낸 운영 명령 수. 나눔은 명령 종류",
      "hasSource": true
    },
    {
      "name": "pg_limit_responses",
      "label": "결제사 한도 초과 응답",
      "unit": "COUNT",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "결제사 한도에 걸린 수"
      ],
      "explain": "아직 셀 수 없다",
      "hasSource": false
    },
    {
      "name": "sales_amount",
      "label": "판매 금액(원)",
      "unit": "WON",
      "period": "판매 시작부터 기준 시각까지",
      "aliases": [
        "매출",
        "얼마 팔았나",
        "판매액"
      ],
      "explain": "승인된 금액의 합에서 입금 되돌림을 뺀 금액. 취소와 환불은 빼지 않는다",
      "hasSource": true
    },
    {
      "name": "refunds",
      "label": "환불·취소(경로별 금액·건수)",
      "unit": "WON",
      "period": "판매 시작부터 기준 시각까지",
      "aliases": [
        "환불 금액",
        "취소된 금액"
      ],
      "explain": "환불한 금액. 나눔은 환불 경로이고 분자가 환불 건수다",
      "hasSource": true
    },
    {
      "name": "cost_per_1000",
      "label": "1회·1,000장당 비용",
      "unit": "WON",
      "period": "판매 시작부터 기준 시각까지",
      "aliases": [
        "표 천 장당 비용"
      ],
      "explain": "아직 셀 수 없다",
      "hasSource": false
    },
    {
      "name": "fee_to_cost",
      "label": "1,000장당 비용 대비 수수료",
      "unit": "RATIO",
      "period": "판매 시작부터 기준 시각까지",
      "aliases": [
        "비용 대비 수수료"
      ],
      "explain": "아직 셀 수 없다",
      "hasSource": false
    },
    {
      "name": "onsite_entry_rate",
      "label": "현장 입장률",
      "unit": "RATIO",
      "period": "공연 날",
      "aliases": [
        "실제로 온 사람 비율",
        "노쇼 비율의 반대",
        "현장 입장률"
      ],
      "explain": "입장한 티켓 나누기 발권한 티켓",
      "hasSource": true
    },
    {
      "name": "demand_forecast_error",
      "label": "수요 예측 오차",
      "unit": "MULTIPLE",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "예측이 맞았나",
        "수요 예측 오차"
      ],
      "explain": "실제 진입 인원 나누기 오픈 30분 전 예측. 예측이 없던 회차는 값이 없다",
      "hasSource": true
    },
    {
      "name": "fraud_appeal_acceptance_rate",
      "label": "부정 예매 소명 인정 비율(오탐률)",
      "unit": "RATIO",
      "period": "판매 시작부터 기준 시각까지",
      "aliases": [
        "부정 예매 오탐률",
        "소명이 인정된 비율"
      ],
      "explain": "소명이 인정된 계정 나누기 소명을 요청한 계정",
      "hasSource": true
    },
    {
      "name": "sold_seats",
      "label": "판매 좌석",
      "unit": "SEAT",
      "period": "판매 시작부터 기준 시각까지",
      "aliases": [
        "몇 석 팔렸나",
        "판매량",
        "팔린 표"
      ],
      "explain": "지금 팔린 좌석 수. 취소와 되돌림을 뺀다",
      "hasSource": true
    },
    {
      "name": "tickets_issued",
      "label": "발권 티켓",
      "unit": "TICKET",
      "period": "판매 시작부터 기준 시각까지",
      "aliases": [
        "발권 장수",
        "유효한 티켓 수"
      ],
      "explain": "지금 유효한 티켓 수. 초대권이 든다",
      "hasSource": true
    },
    {
      "name": "funnel",
      "label": "퍼널 단계 누적",
      "unit": "COUNT",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "단계마다 몇 명 남았나",
        "어디서 많이 떠났나"
      ],
      "explain": "입장부터 발권까지 단계마다 닿은 수",
      "hasSource": true
    },
    {
      "name": "queue",
      "label": "대기열 누적",
      "unit": "COUNT",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "대기열 누적",
        "들어오고 나간 수"
      ],
      "explain": "대기열에 들어온 번호와 입장한 수. 같은 사람이 여러 번이면 여러 번 센다",
      "hasSource": true
    },
    {
      "name": "orders",
      "label": "주문 수(승인 결제)",
      "unit": "COUNT",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "주문 수",
        "몇 건 결제됐나"
      ],
      "explain": "결제가 승인된 주문 수",
      "hasSource": true
    },
    {
      "name": "payment_failures",
      "label": "결제 실패 수",
      "unit": "COUNT",
      "period": "판매 시작부터 오픈 7일 뒤까지",
      "aliases": [
        "결제 실패 건수",
        "결제가 몇 번 실패했나"
      ],
      "explain": "실패한 결제의 수",
      "hasSource": true
    }
  ],
  "views": [
    {
      "name": "ast_event",
      "description": "회차마다 한 줄. 공연명, 장르, 공연장, 판매 시작과 공연 시작 시각, 좌석 수, 매진 시각",
      "columns": [
        {
          "name": "event_label",
          "label": "회차",
          "unit": "NONE",
          "description": "공연명과 공연 시각. 여러 회차를 견줄 때는 이 칸으로 나눈다",
          "names": "event"
        },
        {
          "name": "close_stage",
          "label": "마감 단계",
          "unit": "NONE",
          "description": "숫자가 얼마나 확정됐는지",
          "values": [
            "잠정(R0)",
            "확정(R1)",
            "확정(R2)",
            "최종(R3)"
          ]
        },
        {
          "name": "production_name",
          "label": "공연명",
          "unit": "NONE",
          "description": "공연 이름",
          "names": "production"
        },
        {
          "name": "genre",
          "label": "장르",
          "unit": "NONE",
          "description": "공연 장르",
          "values": [
            "콘서트",
            "뮤지컬",
            "연극",
            "클래식",
            "페스티벌",
            "팬미팅",
            "기타"
          ]
        },
        {
          "name": "venue_name",
          "label": "공연장",
          "unit": "NONE",
          "description": "공연장 이름"
        },
        {
          "name": "open_at",
          "label": "판매 시작",
          "unit": "NONE",
          "description": "판매를 시작한 한국 시각"
        },
        {
          "name": "starts_at",
          "label": "공연 시작",
          "unit": "NONE",
          "description": "공연이 시작하는 한국 시각"
        },
        {
          "name": "show_weekday",
          "label": "공연 요일",
          "unit": "NONE",
          "description": "공연하는 요일",
          "values": [
            "월요일",
            "화요일",
            "수요일",
            "목요일",
            "금요일",
            "토요일",
            "일요일"
          ]
        },
        {
          "name": "seat_count",
          "label": "판매 대상 좌석",
          "unit": "SEAT",
          "description": "팔 수 있는 좌석 수"
        },
        {
          "name": "size_name",
          "label": "규모",
          "unit": "NONE",
          "description": "공연 규모",
          "values": [
            "대형",
            "중형",
            "소형",
            "모름"
          ]
        },
        {
          "name": "assignment_name",
          "label": "좌석 고르는 방식",
          "unit": "NONE",
          "description": "직접 고르는지, 시스템이 정해 주는지",
          "values": [
            "직접 고르기",
            "자동 배정",
            "모름"
          ]
        },
        {
          "name": "per_person_limit",
          "label": "1인 한도",
          "unit": "SEAT",
          "description": "한 사람이 살 수 있는 좌석 수"
        },
        {
          "name": "sold_out_at",
          "label": "매진 시각",
          "unit": "NONE",
          "description": "처음 매진된 한국 시각. 매진되지 않았으면 비어 있다"
        },
        {
          "name": "as_of",
          "label": "기준 시각",
          "unit": "NONE",
          "description": "이 숫자를 계산한 한국 시각"
        }
      ]
    },
    {
      "name": "ast_metric",
      "description": "회차 × 지표 × 나눔마다 한 줄. 미리 정의한 지표 마흔둘의 값과 같은 규모 공연의 기준선",
      "columns": [
        {
          "name": "event_label",
          "label": "회차",
          "unit": "NONE",
          "description": "공연명과 공연 시각. 여러 회차를 견줄 때는 이 칸으로 나눈다",
          "names": "event"
        },
        {
          "name": "close_stage",
          "label": "마감 단계",
          "unit": "NONE",
          "description": "숫자가 얼마나 확정됐는지",
          "values": [
            "잠정(R0)",
            "확정(R1)",
            "확정(R2)",
            "최종(R3)"
          ]
        },
        {
          "name": "metric",
          "label": "지표 코드",
          "unit": "NONE",
          "description": "지표의 이름표. 지표 목록에 적은 영어 이름이다"
        },
        {
          "name": "metric_name",
          "label": "지표",
          "unit": "NONE",
          "description": "지표의 한국어 이름"
        },
        {
          "name": "breakdown_name",
          "label": "나눔",
          "unit": "NONE",
          "description": "결제사나 환불 경로처럼 지표를 나눈 칸. 나누지 않은 전체는 전체다"
        },
        {
          "name": "unit",
          "label": "단위",
          "unit": "NONE",
          "description": "값의 단위"
        },
        {
          "name": "value",
          "label": "값",
          "unit": "NONE",
          "description": "지표의 값. 셀 수 없으면 비어 있다"
        },
        {
          "name": "numerator",
          "label": "분자",
          "unit": "NONE",
          "description": "비율의 분자"
        },
        {
          "name": "denominator",
          "label": "분모",
          "unit": "NONE",
          "description": "비율의 분모"
        },
        {
          "name": "sample",
          "label": "표본 수",
          "unit": "COUNT",
          "description": "값을 셈한 건수"
        },
        {
          "name": "source_ok",
          "label": "셀 수 있는지",
          "unit": "NONE",
          "description": "1이면 자료가 있고 0이면 아직 셀 수 없다"
        },
        {
          "name": "baseline_shape",
          "label": "기준선 모양",
          "unit": "NONE",
          "description": "같은 규모 공연이 몇 회나 모였는지",
          "values": [
            "기준선 없음",
            "범위(근거 약함)",
            "중앙값과 사분위"
          ]
        },
        {
          "name": "baseline_events",
          "label": "기준선 회차 수",
          "unit": "COUNT",
          "description": "같은 규모 공연의 회차 수"
        },
        {
          "name": "baseline_median",
          "label": "기준선 중앙값",
          "unit": "NONE",
          "description": "같은 규모 공연의 중앙값"
        },
        {
          "name": "baseline_min",
          "label": "기준선 최솟값",
          "unit": "NONE",
          "description": "같은 규모 공연의 가장 작은 값"
        },
        {
          "name": "baseline_max",
          "label": "기준선 최댓값",
          "unit": "NONE",
          "description": "같은 규모 공연의 가장 큰 값"
        }
      ]
    },
    {
      "name": "ast_tier",
      "description": "회차 × 등급마다 한 줄. 가격, 좌석 수, 지금 팔린 좌석, 매진까지 걸린 분",
      "columns": [
        {
          "name": "event_label",
          "label": "회차",
          "unit": "NONE",
          "description": "공연명과 공연 시각. 여러 회차를 견줄 때는 이 칸으로 나눈다",
          "names": "event"
        },
        {
          "name": "close_stage",
          "label": "마감 단계",
          "unit": "NONE",
          "description": "숫자가 얼마나 확정됐는지",
          "values": [
            "잠정(R0)",
            "확정(R1)",
            "확정(R2)",
            "최종(R3)"
          ]
        },
        {
          "name": "tier_name",
          "label": "등급",
          "unit": "NONE",
          "description": "등급 이름. 이 회차의 등급은 질문과 함께 준다",
          "names": "tier"
        },
        {
          "name": "price_rank",
          "label": "가격 순위",
          "unit": "NONE",
          "description": "가장 비싼 등급이 1"
        },
        {
          "name": "price",
          "label": "가격",
          "unit": "WON",
          "description": "좌석 한 자리의 값"
        },
        {
          "name": "seat_count",
          "label": "좌석 수",
          "unit": "SEAT",
          "description": "이 등급의 좌석 수"
        },
        {
          "name": "net_seats",
          "label": "지금 팔린 좌석",
          "unit": "SEAT",
          "description": "판 좌석에서 취소와 되돌림을 뺀 수"
        },
        {
          "name": "sold_out_minute",
          "label": "매진까지 걸린 분",
          "unit": "MINUTE",
          "description": "오픈 뒤 몇 분에 매진됐는지. 매진되지 않았으면 비어 있다"
        }
      ]
    },
    {
      "name": "ast_section",
      "description": "회차 × 구역마다 한 줄. 좌석 수와 오픈 7일 뒤까지 판 좌석, 돌아온 좌석",
      "columns": [
        {
          "name": "event_label",
          "label": "회차",
          "unit": "NONE",
          "description": "공연명과 공연 시각. 여러 회차를 견줄 때는 이 칸으로 나눈다",
          "names": "event"
        },
        {
          "name": "close_stage",
          "label": "마감 단계",
          "unit": "NONE",
          "description": "숫자가 얼마나 확정됐는지",
          "values": [
            "잠정(R0)",
            "확정(R1)",
            "확정(R2)",
            "최종(R3)"
          ]
        },
        {
          "name": "section_name",
          "label": "구역",
          "unit": "NONE",
          "description": "구역 이름. 이 회차의 구역은 질문과 함께 준다",
          "names": "section"
        },
        {
          "name": "seat_count",
          "label": "좌석 수",
          "unit": "SEAT",
          "description": "이 구역의 좌석 수"
        },
        {
          "name": "sold_seats",
          "label": "판 좌석",
          "unit": "SEAT",
          "description": "판 좌석. 나중에 취소된 좌석도 든다"
        },
        {
          "name": "returned_seats",
          "label": "돌아온 좌석",
          "unit": "SEAT",
          "description": "취소로 다시 나온 좌석"
        }
      ]
    },
    {
      "name": "ast_sales_minute",
      "description": "회차 × 오픈 뒤 분 × 등급 × 구역마다 한 줄. 오픈 7일 뒤까지 판 좌석과 금액, 잡은 좌석",
      "columns": [
        {
          "name": "event_label",
          "label": "회차",
          "unit": "NONE",
          "description": "공연명과 공연 시각. 여러 회차를 견줄 때는 이 칸으로 나눈다",
          "names": "event"
        },
        {
          "name": "close_stage",
          "label": "마감 단계",
          "unit": "NONE",
          "description": "숫자가 얼마나 확정됐는지",
          "values": [
            "잠정(R0)",
            "확정(R1)",
            "확정(R2)",
            "최종(R3)"
          ]
        },
        {
          "name": "open_minute",
          "label": "오픈 뒤 분",
          "unit": "MINUTE",
          "description": "판매 시작을 0으로 센 분. 오픈 전은 음수다. 60부터는 10분을 한 줄로 묶어 60, 70, 80으로 적는다"
        },
        {
          "name": "minute_width",
          "label": "한 줄의 분",
          "unit": "MINUTE",
          "description": "이 줄이 몇 분을 묶었는지(1이나 10). 분당 수는 이 값으로 나눈다"
        },
        {
          "name": "tier_name",
          "label": "등급",
          "unit": "NONE",
          "description": "등급 이름. 이 회차의 등급은 질문과 함께 준다",
          "names": "tier"
        },
        {
          "name": "section_name",
          "label": "구역",
          "unit": "NONE",
          "description": "구역 이름. 이 회차의 구역은 질문과 함께 준다",
          "names": "section"
        },
        {
          "name": "sold_seats",
          "label": "판 좌석",
          "unit": "SEAT",
          "description": "판 좌석. 나중에 취소된 좌석도 든다"
        },
        {
          "name": "sales_amount",
          "label": "판매 금액",
          "unit": "WON",
          "description": "판 금액. 취소와 환불은 빼지 않는다"
        },
        {
          "name": "held_seats",
          "label": "잡은 좌석",
          "unit": "SEAT",
          "description": "결제 전에 잡은 좌석 수"
        },
        {
          "name": "expired_seats",
          "label": "풀린 좌석",
          "unit": "SEAT",
          "description": "시간이 지나 풀린 좌석 수"
        }
      ]
    },
    {
      "name": "ast_sales_daily",
      "description": "회차 × 날짜 × 등급마다 한 줄. 판 좌석, 지금 팔린 좌석, 판매 금액",
      "columns": [
        {
          "name": "event_label",
          "label": "회차",
          "unit": "NONE",
          "description": "공연명과 공연 시각. 여러 회차를 견줄 때는 이 칸으로 나눈다",
          "names": "event"
        },
        {
          "name": "close_stage",
          "label": "마감 단계",
          "unit": "NONE",
          "description": "숫자가 얼마나 확정됐는지",
          "values": [
            "잠정(R0)",
            "확정(R1)",
            "확정(R2)",
            "최종(R3)"
          ]
        },
        {
          "name": "day",
          "label": "날짜",
          "unit": "NONE",
          "description": "한국 날짜"
        },
        {
          "name": "tier_name",
          "label": "등급",
          "unit": "NONE",
          "description": "등급 이름. 이 회차의 등급은 질문과 함께 준다",
          "names": "tier"
        },
        {
          "name": "sold_seats",
          "label": "판 좌석",
          "unit": "SEAT",
          "description": "판 좌석. 나중에 취소된 좌석도 든다"
        },
        {
          "name": "net_seats",
          "label": "지금 팔린 좌석",
          "unit": "SEAT",
          "description": "판 좌석에서 그날의 취소와 되돌림을 뺀 수. 취소가 많은 날은 음수다"
        },
        {
          "name": "sales_amount",
          "label": "판매 금액",
          "unit": "WON",
          "description": "판 금액에서 입금 되돌림을 뺀 값. 취소와 환불은 빼지 않는다"
        }
      ]
    },
    {
      "name": "ast_refund_daily",
      "description": "회차 × 날짜 × 등급 × 환불 경로마다 한 줄. 환불 건수와 금액",
      "columns": [
        {
          "name": "event_label",
          "label": "회차",
          "unit": "NONE",
          "description": "공연명과 공연 시각. 여러 회차를 견줄 때는 이 칸으로 나눈다",
          "names": "event"
        },
        {
          "name": "close_stage",
          "label": "마감 단계",
          "unit": "NONE",
          "description": "숫자가 얼마나 확정됐는지",
          "values": [
            "잠정(R0)",
            "확정(R1)",
            "확정(R2)",
            "최종(R3)"
          ]
        },
        {
          "name": "day",
          "label": "날짜",
          "unit": "NONE",
          "description": "한국 날짜"
        },
        {
          "name": "tier_name",
          "label": "등급",
          "unit": "NONE",
          "description": "등급 이름. 이 회차의 등급은 질문과 함께 준다",
          "names": "tier"
        },
        {
          "name": "route_name",
          "label": "환불 경로",
          "unit": "NONE",
          "description": "어떤 까닭으로 돌려줬는지",
          "values": [
            "본인 취소",
            "회차 취소",
            "예외 환불",
            "발권하지 못해 돌려줌",
            "매표소 취소"
          ]
        },
        {
          "name": "refund_count",
          "label": "환불 건수",
          "unit": "COUNT",
          "description": "돌려준 건수"
        },
        {
          "name": "refund_amount",
          "label": "환불 금액",
          "unit": "WON",
          "description": "돌려준 금액"
        }
      ]
    },
    {
      "name": "ast_flow_minute",
      "description": "회차 × 오픈 뒤 분마다 한 줄. 대기열 진입, 입장, 결제, 발권의 흐름",
      "columns": [
        {
          "name": "event_label",
          "label": "회차",
          "unit": "NONE",
          "description": "공연명과 공연 시각. 여러 회차를 견줄 때는 이 칸으로 나눈다",
          "names": "event"
        },
        {
          "name": "close_stage",
          "label": "마감 단계",
          "unit": "NONE",
          "description": "숫자가 얼마나 확정됐는지",
          "values": [
            "잠정(R0)",
            "확정(R1)",
            "확정(R2)",
            "최종(R3)"
          ]
        },
        {
          "name": "open_minute",
          "label": "오픈 뒤 분",
          "unit": "MINUTE",
          "description": "판매 시작을 0으로 센 분. 오픈 전은 음수다. 60부터는 10분을 한 줄로 묶어 60, 70, 80으로 적는다"
        },
        {
          "name": "minute_width",
          "label": "한 줄의 분",
          "unit": "MINUTE",
          "description": "이 줄이 몇 분을 묶었는지(1이나 10). 분당 수는 이 값으로 나눈다"
        },
        {
          "name": "entries",
          "label": "대기열 진입",
          "unit": "COUNT",
          "description": "대기열에 들어온 수"
        },
        {
          "name": "admissions",
          "label": "입장",
          "unit": "COUNT",
          "description": "예매 화면에 들어간 수"
        },
        {
          "name": "turns",
          "label": "차례 도달",
          "unit": "COUNT",
          "description": "차례가 온 수"
        },
        {
          "name": "missed_turns",
          "label": "차례 뒤 미입장",
          "unit": "COUNT",
          "description": "차례가 왔는데 들어오지 않은 수"
        },
        {
          "name": "challenged",
          "label": "추가 검증",
          "unit": "COUNT",
          "description": "추가 검증으로 보낸 수. 1~4건이면 비어 있다"
        },
        {
          "name": "payments_accepted",
          "label": "결제 접수",
          "unit": "COUNT",
          "description": "결제를 접수한 수"
        },
        {
          "name": "payments_approved",
          "label": "결제 승인",
          "unit": "COUNT",
          "description": "결제가 승인된 수"
        },
        {
          "name": "payments_failed",
          "label": "결제 실패",
          "unit": "COUNT",
          "description": "결제가 실패한 수"
        },
        {
          "name": "tickets_issued",
          "label": "발권",
          "unit": "TICKET",
          "description": "발권한 티켓 수"
        }
      ]
    },
    {
      "name": "ast_stage",
      "description": "회차 × 단계마다 한 줄(여섯 줄). 대기열 진입부터 발권까지 남은 수",
      "columns": [
        {
          "name": "event_label",
          "label": "회차",
          "unit": "NONE",
          "description": "공연명과 공연 시각. 여러 회차를 견줄 때는 이 칸으로 나눈다",
          "names": "event"
        },
        {
          "name": "close_stage",
          "label": "마감 단계",
          "unit": "NONE",
          "description": "숫자가 얼마나 확정됐는지",
          "values": [
            "잠정(R0)",
            "확정(R1)",
            "확정(R2)",
            "최종(R3)"
          ]
        },
        {
          "name": "stage_order",
          "label": "단계 차례",
          "unit": "NONE",
          "description": "1이 대기열 진입, 6이 발권"
        },
        {
          "name": "stage_name",
          "label": "단계",
          "unit": "NONE",
          "description": "단계 이름",
          "values": [
            "대기열 진입",
            "입장",
            "첫 좌석 잡기",
            "결제 접수",
            "결제 승인",
            "발권"
          ]
        },
        {
          "name": "people",
          "label": "수",
          "unit": "COUNT",
          "description": "그 단계에 닿은 수. 셀 수 없으면 비어 있다"
        },
        {
          "name": "ratio_to_previous",
          "label": "앞 단계에 대한 비율",
          "unit": "RATIO",
          "description": "바로 앞 단계에서 남은 비율"
        },
        {
          "name": "source_ok",
          "label": "셀 수 있는지",
          "unit": "NONE",
          "description": "1이면 자료가 있고 0이면 아직 셀 수 없다"
        }
      ]
    },
    {
      "name": "ast_payment",
      "description": "회차 × 오픈 뒤 분 × 결제사 × 수단 × 결과 × 실패 까닭마다 한 줄. 결제 시도 수와 금액",
      "columns": [
        {
          "name": "event_label",
          "label": "회차",
          "unit": "NONE",
          "description": "공연명과 공연 시각. 여러 회차를 견줄 때는 이 칸으로 나눈다",
          "names": "event"
        },
        {
          "name": "close_stage",
          "label": "마감 단계",
          "unit": "NONE",
          "description": "숫자가 얼마나 확정됐는지",
          "values": [
            "잠정(R0)",
            "확정(R1)",
            "확정(R2)",
            "최종(R3)"
          ]
        },
        {
          "name": "open_minute",
          "label": "오픈 뒤 분",
          "unit": "MINUTE",
          "description": "판매 시작을 0으로 센 분. 오픈 전은 음수다. 60부터는 10분을 한 줄로 묶어 60, 70, 80으로 적는다"
        },
        {
          "name": "minute_width",
          "label": "한 줄의 분",
          "unit": "MINUTE",
          "description": "이 줄이 몇 분을 묶었는지(1이나 10). 분당 수는 이 값으로 나눈다"
        },
        {
          "name": "pg_name",
          "label": "결제사",
          "unit": "NONE",
          "description": "결제를 처리한 회사",
          "values": [
            "토스페이먼츠",
            "포트원",
            "결제사 시뮬레이터",
            "결제사 없음"
          ]
        },
        {
          "name": "pay_method_name",
          "label": "결제 수단",
          "unit": "NONE",
          "description": "카드나 계좌이체 같은 수단",
          "values": [
            "카드",
            "간편결제",
            "계좌이체",
            "기타",
            "모름"
          ]
        },
        {
          "name": "result_name",
          "label": "결과",
          "unit": "NONE",
          "description": "결제의 결과",
          "values": [
            "승인",
            "실패",
            "결과 모름",
            "입금 대기"
          ]
        },
        {
          "name": "failure_name",
          "label": "실패 까닭",
          "unit": "NONE",
          "description": "왜 실패했는지",
          "values": [
            "카드사 거절",
            "결제창을 닫음",
            "금액 확인 실패",
            "승인 시간 지남",
            "결제사 오류",
            "결제사 한도 초과",
            "입금 취소",
            "실패 아님"
          ]
        },
        {
          "name": "attempts",
          "label": "시도 수",
          "unit": "COUNT",
          "description": "결제를 시도한 수"
        },
        {
          "name": "amount",
          "label": "금액",
          "unit": "WON",
          "description": "시도한 금액"
        }
      ]
    },
    {
      "name": "ast_entry",
      "description": "회차 × 입장 구역 × 10분마다 한 줄. 공연 날 입장, 거부, 이상 표시",
      "columns": [
        {
          "name": "event_label",
          "label": "회차",
          "unit": "NONE",
          "description": "공연명과 공연 시각. 여러 회차를 견줄 때는 이 칸으로 나눈다",
          "names": "event"
        },
        {
          "name": "close_stage",
          "label": "마감 단계",
          "unit": "NONE",
          "description": "숫자가 얼마나 확정됐는지",
          "values": [
            "잠정(R0)",
            "확정(R1)",
            "확정(R2)",
            "최종(R3)"
          ]
        },
        {
          "name": "gate_name",
          "label": "입장 구역",
          "unit": "NONE",
          "description": "표를 확인한 입구"
        },
        {
          "name": "slot_at",
          "label": "시각",
          "unit": "NONE",
          "description": "10분마다의 한국 시각"
        },
        {
          "name": "entries",
          "label": "입장",
          "unit": "TICKET",
          "description": "들어간 티켓 수"
        },
        {
          "name": "rejects",
          "label": "거부",
          "unit": "COUNT",
          "description": "거부한 수"
        },
        {
          "name": "flags",
          "label": "이상 표시",
          "unit": "COUNT",
          "description": "이상하다고 표시한 수. 1~4건이면 비어 있다"
        }
      ]
    }
  ],
  "choiceExamples": [
    {
      "ask": "이번에 표를 얼마어치 팔았어?",
      "tool": "use_metrics",
      "metrics": [
        "sales_amount"
      ],
      "compare": "none"
    },
    {
      "ask": "사람들이 왜 결제에 실패했는지 알려줘",
      "tool": "use_metrics",
      "metrics": [
        "payment_failure_share",
        "payment_failures"
      ],
      "compare": "none"
    },
    {
      "ask": "좌석을 놓친 사람이 지난번보다 많았어?",
      "tool": "use_metrics",
      "metrics": [
        "hold_conflict_rate"
      ],
      "compare": "previous"
    },
    {
      "ask": "비슷한 크기 공연에 견주면 매진이 빨랐나?",
      "tool": "use_metrics",
      "metrics": [
        "sold_out_minutes"
      ],
      "compare": "same_size"
    },
    {
      "ask": "10월 3일 공연과 매출을 견줘 줘",
      "tool": "use_metrics",
      "metrics": [
        "sales_amount"
      ],
      "compare": "words",
      "compareWords": "10월 3일 공연"
    },
    {
      "ask": "R석이랑 S석 중에 뭐가 먼저 나갔어?",
      "tool": "needs_sql",
      "compare": "none",
      "instead": [
        "tier_sold_out_gap",
        "sold_out_minutes"
      ]
    },
    {
      "ask": "저녁 8시 반까지 결제가 몇 건이었어?",
      "tool": "needs_sql",
      "compare": "none",
      "instead": [
        "orders"
      ]
    },
    {
      "ask": "전환율 좀 보여 줘",
      "tool": "ask_back",
      "question": "어떤 전환율을 볼까요?",
      "options": [
        "입장한 사람 가운데 산 비율",
        "단계마다 남은 비율"
      ]
    },
    {
      "ask": "실패가 많았어?",
      "tool": "ask_back",
      "question": "어떤 실패를 볼까요?",
      "options": [
        "결제 실패",
        "다른 사람이 먼저 잡은 좌석",
        "추가 검증 실패"
      ]
    },
    {
      "ask": "휴대폰으로 산 사람은 몇 명이야?",
      "tool": "cannot_answer",
      "reason": "NO_DATA",
      "missing": "기기 종류",
      "instead": [
        "orders",
        "entries"
      ]
    },
    {
      "ask": "좌석을 가장 많이 산 사람이 누구야?",
      "tool": "cannot_answer",
      "reason": "PERSON",
      "missing": "사람 한 명의 기록",
      "instead": [
        "orders"
      ]
    },
    {
      "ask": "내년 봄 공연은 얼마나 팔릴까?",
      "tool": "cannot_answer",
      "reason": "FORECAST",
      "missing": "앞으로의 판매",
      "instead": [
        "sale_rate_eve"
      ]
    }
  ],
  "sqlExamples": [
    {
      "ask": "오픈하고 30분 동안 등급마다 몇 석을 잡았어?",
      "restated": "등급마다 오픈 뒤 30분 동안 잡은 좌석 수",
      "sql": "SELECT tier_name, sum(held_seats) AS held FROM gold.ast_sales_minute WHERE open_minute BETWEEN 0 AND 29 GROUP BY tier_name ORDER BY held DESC",
      "columns": [
        {
          "name": "tier_name",
          "label": "등급",
          "unit": "NONE"
        },
        {
          "name": "held",
          "label": "잡은 좌석",
          "unit": "SEAT"
        }
      ]
    },
    {
      "ask": "요일마다 매출이 어떻게 달라?",
      "restated": "요일마다 판매 금액",
      "sql": "SELECT toDayOfWeek(day) AS weekday, sum(sales_amount) AS amount FROM gold.ast_sales_daily GROUP BY weekday ORDER BY weekday",
      "columns": [
        {
          "name": "weekday",
          "label": "요일(월요일이 1)",
          "unit": "NONE"
        },
        {
          "name": "amount",
          "label": "판매 금액",
          "unit": "WON"
        }
      ]
    },
    {
      "ask": "카드 결제만 실패율을 결제사별로 보여 줘",
      "restated": "카드로 결제한 시도에서 결제사마다 실패한 비율",
      "sql": "SELECT pg_name, sumIf(attempts, result_name = '실패') / sum(attempts) AS failure_ratio FROM gold.ast_payment WHERE pay_method_name = '카드' GROUP BY pg_name ORDER BY failure_ratio DESC",
      "columns": [
        {
          "name": "pg_name",
          "label": "결제사",
          "unit": "NONE"
        },
        {
          "name": "failure_ratio",
          "label": "실패한 비율",
          "unit": "RATIO"
        }
      ]
    },
    {
      "ask": "분당 입장이 가장 많았던 때 세 번을 알려줘",
      "restated": "분당 입장 수가 가장 많았던 시간 셋",
      "sql": "SELECT open_minute, admissions / minute_width AS per_minute FROM gold.ast_flow_minute ORDER BY per_minute DESC LIMIT 3",
      "columns": [
        {
          "name": "open_minute",
          "label": "오픈 뒤 분",
          "unit": "MINUTE"
        },
        {
          "name": "per_minute",
          "label": "분당 입장",
          "unit": "COUNT"
        }
      ]
    },
    {
      "ask": "회차마다 가장 비싼 등급이 몇 퍼센트 팔렸어?",
      "restated": "회차마다 가장 비싼 등급의 지금 팔린 비율",
      "sql": "SELECT event_label, sum(net_seats) / sum(seat_count) AS sold_ratio FROM gold.ast_tier WHERE price_rank = 1 GROUP BY event_label ORDER BY event_label",
      "columns": [
        {
          "name": "event_label",
          "label": "회차",
          "unit": "NONE"
        },
        {
          "name": "sold_ratio",
          "label": "팔린 비율",
          "unit": "RATIO"
        }
      ]
    },
    {
      "ask": "환불 금액이 전날보다 얼마나 늘었는지 날짜별로 보여 줘",
      "restated": "날짜마다 환불 금액과 바로 앞 환불 날에 견준 차이",
      "sql": "SELECT day, amount, amount - lagInFrame(amount, 1, amount) OVER (ORDER BY day ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) AS change FROM (SELECT day, sum(refund_amount) AS amount FROM gold.ast_refund_daily GROUP BY day) ORDER BY day",
      "columns": [
        {
          "name": "day",
          "label": "날짜",
          "unit": "NONE"
        },
        {
          "name": "amount",
          "label": "환불 금액",
          "unit": "WON"
        },
        {
          "name": "change",
          "label": "앞 환불 날과의 차이",
          "unit": "WON"
        }
      ]
    },
    {
      "ask": "입구마다 거부가 몇 건 있었어?",
      "restated": "입장 구역마다 거부한 수",
      "sql": "SELECT gate_name, sum(rejects) AS rejects FROM gold.ast_entry GROUP BY gate_name ORDER BY rejects DESC",
      "columns": [
        {
          "name": "gate_name",
          "label": "입장 구역",
          "unit": "NONE"
        },
        {
          "name": "rejects",
          "label": "거부",
          "unit": "COUNT"
        }
      ]
    },
    {
      "ask": "비 오는 날에 덜 팔렸어?",
      "restated": "날씨에 따른 판매 차이",
      "cannotAnswer": "NO_DATA",
      "missing": "날씨"
    }
  ]
};
