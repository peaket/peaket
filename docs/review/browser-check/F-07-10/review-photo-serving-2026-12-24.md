# F-07-10 T2 후기 사진 — 로컬 데모의 공개 주소로 사진이 나오는지 확인(2026-12-24)

- **작업**: LCH-150-photo-2026-12-24. [2026-12-16 확인](review-photo-2026-12-16.md)의 4번(목록의 사진이 404)을 고친 뒤의 확인이다. 결정은 [ADR-0528](../../../adr/0528-local-demo-image-origin.md).
- **무대**: kind 클러스터를 띄우지 않고 필요한 컨테이너만 바깥과 끊긴 Docker 네트워크에 띄웠다. moto 5.2.5, `peaket/core-svc:demo`로 띄운 image-worker·모의 악성 코드 검사기·이미지 출처(뒤의 둘은 `demo-objects.mjs`가 만드는 파드의 명령·환경·사용자·읽기 전용 설정), Envoy Gateway v1.10.0, Envoy v1.40.2.
- **게이트웨이**: `demoGatewayObjects`가 만든 `gw-fan`의 `www` 리스너와 `www` 라우트 일곱을 Envoy Gateway가 번역하게 했다. 라우트의 맞춤 규칙은 그대로이고, 백엔드 참조만 컨테이너 주소로 바꿨다. 웹 앱 자리에는 404만 답하는 서버를 두었다.
- **올리기**: core-svc의 실제 올리기 코드(`ReviewImages`)로 1,600×1,200 PNG를 올려 `READY`를 받았다. 후기·이미지 작업 저장소는 메모리 구현이다.

## 결과(모두 `https://www.peaket.example`로 요청)

| 요청 | 응답 | 받은 곳 |
| --- | --- | --- |
| 응답의 `thumbnailUrl`(`/review/{ID}/240.webp`) GET·HEAD | 200 `image/webp` | 이미지 출처 |
| `/review/{ID}/1280.webp` | 200 `image/webp` | 이미지 출처 |
| `…/240.webp?tagging` | 200 사진(태그 목록이 아님) | 이미지 출처 |
| 원본만 있고 게시되지 않은 ID의 `240.webp` | 404 | 이미지 출처 |
| `/quarantine/review/{ID}`(moto에 실제로 있음) | 404 | 웹 앱 자리 |
| `/staging/…`, `/review/../quarantine/…`, `/review/..%2fquarantine…`(307 뒤), `/peaket-image/quarantine/…`, `/peaket-image?list-type=2`, `/review/` | 404 | 웹 앱 자리 |
| 게시된 사진에 PUT·DELETE | 405, 사진은 그대로 200 | 이미지 출처 |

같은 원본을 moto에 서명 없이 바로 물으면 403이다(버킷 정책이 한 번 더 막는다). 버킷 목록은 moto가 서명 없이도 200으로 답하므로, 막는 곳은 이미지 출처다.

## 확인하다 찾은 것

1. **게이트웨이 정규식 크기**: 처음 쓴 식(이미지 ID의 자릿수까지 적음)을 Envoy가 `RE2 program size of 130 > max program size of 100`으로 거절했고, `www` 라우트 설정 전체가 적용되지 않았다. 짧은 식으로 바꾸고, 반복 횟수를 적지 못하게 시험(LCH150-T2 ①)을 두었다.
2. **모의 악성 코드 검사기가 죽음**: 목록을 읽은 뒤 core-svc가 원본을 지우면 404 오류로 프로세스가 끝났다. 데모에서는 파드가 재시작을 되풀이하고, 그동안 올린 사진은 503이 될 수 있다. 지워진 객체는 건너뛰게 고쳤다(LCH150-T2 ⑨).

## 확인하지 못한 것

- 전체 kind 데모의 후기 화면에서 사진이 그려지는지(브라우저). 아래 명령으로 본다.
- 관제 콘솔(다른 출처)에서 사진이 보이는지. 응답 머리 `cross-origin-resource-policy: cross-origin`만 확인했다.
- 실제 S3·CDN·IRSA(T4).

## 전체 데모에서 볼 명령

이미지를 다시 굽지 않아도 된다(새 파드는 core-svc 이미지를 다시 쓰고, 스크립트는 ConfigMap으로 싣는다).

```bash
node tools/local/cluster.mjs demo --skip-build
node tools/local/cluster.mjs demo-seed --apply
node tools/local/cluster.mjs demo-status   # 워크로드 19개
```

팬으로 로그인해 `/events/{eventId}?review=new`에서 사진을 올리고 저장한 뒤 `?reviews=all`에서 사진이 보이는지 본다. 주소만 볼 때는 올리기 응답의 `thumbnailUrl` 경로로:

```bash
curl -sk -o /dev/null -w '%{http_code} %{content_type}\n' --resolve www.peaket.example:18441:127.0.0.1 "https://www.peaket.example:18441/review/<이미지 ID>/240.webp"       # 200 image/webp
curl -sk -o /dev/null -w '%{http_code}\n' --resolve www.peaket.example:18441:127.0.0.1 "https://www.peaket.example:18441/quarantine/review/<이미지 ID>"                  # 404
```
