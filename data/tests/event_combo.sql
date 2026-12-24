-- 사건의 짝(asvs analytics 2.2.3). 토픽마다 실리는 때가 달라 잠깐 어긋날 수 있어 경고만 낸다. 건수는 quality_check 'event_combo'로 리포트에 남는다
{{ config(severity='warn') }}
{{ event_combo_rows() }}
