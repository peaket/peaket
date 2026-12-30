# ASVS 추적 표: 계정 입장 기기(자동 등록·활성 1대·마이페이지 관리)

- **독자와 용도**: 계정 입장 기기 등록·활성 전환·삭제와 월렛 QR 활성 기기 제한을 구현하거나 검토하는 엔지니어와 보안 검토자가, 적용한 통제와 시험을 확인할 때 참조한다. 구현 전에 이 표를 먼저 쓴다(docs/architecture.md §8.2).
- **대상 기능 범위**: 마이티켓 진입 자동 기기 등록, 계정당 최대 3대(활성 1대 + 예비) 입장 기기, 활성 기기 전환·삭제 시 티켓별 `device_key` 바인딩 교체, 마이페이지 입장 기기 관리, 로그아웃 시 티켓 화면 캐시 정리와 기기 등록 유지·공용 기기 자동 해제.
- **보안 검증 기준**: OWASP ASVS 5.0.0 Level 2 중 업무 로직(V2), 웹 프런트엔드(V3), 세션(V7), 인가(V8), 암호(V11), 데이터 보호(V14), 안전한 코딩(V15)의 이 기능에 닿는 항목. 다른 항목은 [offline-gate.md](offline-gate.md)·[auth.md](auth.md)·[frontend.md](frontend.md)를 따른다.
- **아키텍처 설계 근거**: [ADR-0493](../../adr/0493-account-admission-device-registry.md), [ADR-0051](../../adr/0051-gate-process-end-to-end.md), [ADR-0363](../../adr/0363-wallet-reissue-push-and-logout-cleanup.md), [docs/features/offline-gate.md](../../features/offline-gate.md) §2, [docs/frontend.md](../../frontend.md) §3.12·§4.2.4.

| ASVS 항목 | 적용 | 구현·시험 |
| --- | --- | --- |
| v5.0.0-2.2.1·2.2.2 | 적용 | `AdmissionDevices`와 `DrizzleAdmissionDeviceStore`가 공개키·플랫폼·이름·한도를 서버 트랜잭션 안에서 검증한다. 화면 값은 판정 근거가 아니다. `admission-devices.test.ts`·`admission-devices-http.test.ts` |
| v5.0.0-2.3.4 | 적용 | 계정 잠금(`pg_advisory_xact_lock`)과 기기 부분 유니크로 활성 1대·상한 3대·동시 등록을 직렬화한다. 활성 전환·삭제·티켓 키 교체·`scanner_change`를 한 트랜잭션에 둔다. `DrizzleAdmissionDeviceStore` |
| v5.0.0-3.3.4 | 적용 | 계정과 기기 API는 `fanCookie` 인증 경로만 쓰고 응답·오류에 키 원문·쿠키를 싣지 않는다. `cache-control: private, no-store` |
| v5.0.0-7.1.1·7.2.1 | 적용 | 기기 API는 세션 신원의 `accountId`만 쓰고 다른 계정 기기는 404 `not-found`로 닫는다. `ticket-svc` 컨트롤러·`MemoryAdmissionDeviceStore` 시험 |
| v5.0.0-8.2.1·8.3.1 | 적용 | 활성 기기 전환·삭제는 서버가 계정 소유와 현재 상태를 다시 보고 판정한다. 클라이언트가 보낸 `active`·티켓 권한을 믿지 않는다 |
| v5.0.0-11.1.1 | 적용 | 개인키는 브라우저 WebCrypto `extractable=false` 키로 `peaket-admission-device` IndexedDB에 두고, 서버에는 공개키 JWK만 보낸다. 계약이 받는 칸만 보내고 개인키 `d`를 거절한다. `admission-device.test.mjs` |
| v5.0.0-14.3.3 | 적용 | 로그아웃은 티켓 화면 캐시(`peaket-wallet`)만 항상 지우고 입장 기기 키는 분리한 `peaket-admission-device`에 둔다. 공용 기기 설정을 켜면 로그아웃 직전에 서버 등록과 로컬 키를 함께 해제한다. 브라우저 프로필 식별자 `clientDeviceId`는 localStorage에 두어 같은 기기 행을 유지하되 키·토큰·연락처가 아니다. `routine.test.mjs`·`session-wiring.test.mjs`·`admission-device.test.mjs` |
| v5.0.0-14.2.1 | 적용 | 오프라인 응답에서 기기 정보를 싣지 않고 캐시된 공개 keyId·활성 여부만 사용한다. 네트워크 실패·게이트웨이 404·서버 장애에도 캐시된 활성 키로 QR을 이어 가며 잘못된 키를 노출하지 않는다. `admission-device.test.mjs` |
| v5.0.0-15.3.3 | 적용 | 활성 기기 폐기·교체는 이전 키 바인딩을 폐기하고 `KEY_REVOKED`·`KEY_REGISTERED` 변경분을 같은 트랜잭션에 남긴다. 실패하면 트랜잭션 전체가 되돌아간다 |
| v5.0.0-2.3.2·8.3.1(표마다 이어진 기기, ADR-0685) | 적용 | 입장이 시작된 뒤 첫 연결은 소셜 재인증 토큰을 요구하고, 지금 다른 키가 유효하거나 입장 시작 때 유효했던 키를 비운 표는 거절해 부스로 보낸다. 판정은 티켓 행 잠금 안에서 한다. 양도·돌려주기·회수는 앞 보유자의 키 폐기를 스캐너 변경분에 남겨 옛 QR이 게이트를 지나지 못하게 한다. `device-keys.test.ts` O-T57 ①, `test-int/admission-device.int.test.ts` O-T57 ②~④ |
| v5.0.0-15.3.1(`admissionKeyId`) | 적용 | 목록과 상세에 싣는 것은 QR에 이미 실리는 공개 값 keyId뿐이고 지금 보유자에게만 준다. 앞 보유자의 폐기된 키는 싣지 않는다. `test-int/wallet-tickets.int.test.ts` |
