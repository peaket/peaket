# 실기기 확인: F-05-10 스캐너 기기 기능(카메라·QR 읽기·진동)

- 날짜: 2026-12-03
- 기기: Xiaomi 2412DPC0AG, Android 16, Chrome 158.0.8127.44, Google Play 서비스 26.45.31
- 확인한 사람: 소유자(휴대폰 조작), 감독 세션(시험 페이지·연결 준비)
- 범위: F-05-10 남은 몫 '실기기 카메라·진동'(GAT-140·GAT-160, T4). 스캐너 앱이 판정에 기대는 브라우저 기능(후면 카메라 `getUserMedia`, QR 읽기 `BarcodeDetector`, `navigator.vibrate`)이 실제 휴대폰에서 동작하는지 본다.

## 환경

- 휴대폰과 PC를 USB 디버깅으로 잇고 `adb reverse tcp:3007 tcp:3007`로 휴대폰 `localhost:3007`을 PC에 이었다. `localhost`라 보안 맥락(카메라 허용 조건)을 만족한다.
- 저장소 밖 일회용 시험 페이지(카메라 켜기 → `BarcodeDetector({formats:['qr_code']})`로 150ms마다 읽기 → 읽으면 `navigator.vibrate([80,40,80])`, 진동 단추, `online`/`offline` 사건)를 PC에서 띄웠다. 시험 QR(`PEAKET-DEVICE-CHECK-OK`)은 PC 화면에 띄웠다.
- 실제 스캐너 앱의 실제 연결 모드(`?live=1`, 로그인·기기 등록·판정)는 이번에 휴대폰으로 열지 못했다. 데모 무대 주소(`*.peaket.example`)를 휴대폰이 풀 길이 없다: 이 Chrome에는 명령줄 플래그 설정(`enable-command-line-on-non-rooted-devices`)이 없고, `localhost` 대리 접속은 DPoP `htu`가 공개 출처(`PEAKET_PUBLIC_ORIGIN`)와 달라 거절된다. 그 흐름은 GAT-140 확인(`docs/review/browser-check/GAT-140.md`, 가짜 카메라·`BarcodeDetector` 대역)이 본다.

## 결과

| 확인 | 결과 | 본 것 |
| --- | --- | --- |
| 보안 맥락 | 통과 | `http://localhost:3007`이 `isSecureContext` 참 |
| 후면 카메라 영상 | 통과 | 권한 허용 뒤 후면 카메라 영상이 나옴 |
| QR 읽기 기능 | 통과 | `BarcodeDetector`가 있고 PC 화면의 시험 QR을 실제로 읽음 |
| 진동 | 통과 | 진동 단추와 QR을 읽은 때 모두 진동. 처음에는 울리지 않았고, 기기 진동 설정을 확인한 뒤 울렸다(이 기기는 시스템 햅틱 설정 `haptic_feedback_enabled`가 0이었다) |
| 오프라인 감지 | 통과 | 비행기 모드를 켰다 끄자 `offline`·`online` 사건을 모두 받음 |

## 남은 것

- 실제 스캐너 앱으로 로그인·근무 준비·판정까지 휴대폰에서 도는 확인(데모 무대 이름 풀이 길이 필요, T4).
- 화면 낭독기(TalkBack) 실기기 확인.
- 현장 운영 메모: Xiaomi 기기는 시스템 진동 설정에 따라 웹 진동이 울리지 않을 수 있다. 관리형 스캐너 기기의 근무 준비 점검 항목에 '진동 확인'을 두는 것을 검토한다.
