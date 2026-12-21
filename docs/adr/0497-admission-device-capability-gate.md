# ADR-0497: 입장 기기 등록 기능 자가 점검과 미지원 브라우저 안내

- **상태**: 채택(2026-12-19, 승인된 구현 계획).
- **관련**: ADR-0493, NFR-019, `apps/web/src/features/admission-device/support.ts`, `apps/web/src/features/admission-device/capability.ts`, `apps/web/src/features/admission-device/client.ts`, `apps/web/src/features/admission-device/ui/AdmissionDeviceUnsupportedDialog.tsx`, `apps/web/src/entities/admission-device/store.ts`, `apps/web/src/widgets/ticket-wallet/ui/WalletLive.tsx`.
- **관련 ID**: NFR-019, SCR-058, 승인 설계 2026-12-19.

## 맥락

- 입장 기기 등록은 WebCrypto P-256 추출 불가 키와 IndexedDB 저장에 의존한다. 사생활 보호 모드·구형 브라우저·인앱 브라우저에서는 API가 있어 보여도 키 저장·재조회가 실패해 서버에 기기 행만 남기거나 QR가 깨질 수 있다.
- 목표 브라우저 밖의 환경에서 이 기능의 버그를 막고, 사용자가 다른 브라우저로 옮길 수 있게 모달로 안내해야 한다. 다만 UA 문자열만으로 기능을 판정하지 않고, 기능 제한이 탐색·예매까지 막으면 안 된다.
- Safari는 7일 이상 방문하지 않거나 사이트 데이터를 지우면 저장소가 비워질 수 있고, 홈 화면 앱은 Safari와 저장소가 분리된다.

## 결정

1. **지원 여부는 브라우저 계열 판정 + 기능 자가 점검으로 정한다.** 인앱 브라우저는 `inApp` 사유다. Chrome·Edge·Firefox·Safari·Samsung·Android Chrome·iOS WebKit 계열을 허용하되 목표 밖 Chromium 파생·알 수 없는 UA는 `unsupported-browser`다. Safari/iOS는 16.4 이상만 허용한다. Chromium·Firefox의 최신 2개 판 조건은 런타임에 고정 번호로 박지 않고 기능 자가 점검으로 근사한다.
2. **자가 점검이 서버 호출보다 먼저다.** `crypto.subtle` P-256 생성·서명과 IndexedDB에 추출 불가 `CryptoKey`를 임시 레코드로 저장·재조회·서명·삭제하는 점검을 마쳐야 한다. 실패하면 키 생성·저장·`POST /v1/admission-devices`를 하지 않고 `phase:'unsupported'`와 사유를 돌려준다. 서버에 실패한 기기 행이 남지 않는다.
3. **제한 범위는 입장 기기 등록·현재 기기 활성화·QR 서명 기능뿐이다.** 목록 조회·다른 기기 삭제·공연 탐색·예매·티켓 조회는 계속 허용한다. 서버는 UA로 막지 않는다.
4. **안내 모달**은 사유별 문구, 지원 브라우저 목록, 기능 제한 범위를 보여 준다. 인앱은 기존 `/open-in-browser?next=…`(SCR-058)로, 그 밖은 현재 주소 복사와 닫기를 제공한다. 마이티켓 자동 등록과 마이페이지 등록·활성화에서 같은 모달을 쓰고, 닫아도 같은 화면에서 반복하지 않는다.
5. **Safari 저장소 보강은 best-effort다.** 등록 성공 뒤 `navigator.storage.persist()`를 한 번 요청하고 거부·실패해도 등록을 막지 않는다. iOS Safari에는 저장소 비움·7일 비활성·홈 화면 앱 분리를 안내한다. 패스키와 App Attest/Play Integrity 하드웨어 증명은 이번 결정에 포함하지 않는다.

## 결과와 한계

- 기능 점검은 브라우저 이름보다 실제 위험을 먼저 막는다. 목표 밖의 정상 환경을 UA만으로 넓게 차단하지 않는다.
- Safari의 7일 저장소 정리는 Web API로 막을 수 없으므로 재등록 안내와 기존 `clientDeviceId` 재사용으로 줄인다. 하드웨어 수준 오프라인 보장은 네이티브 앱 범위다.
