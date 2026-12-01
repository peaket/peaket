# 로컬 릴리스 플래그

`peaket.json`은 flagd 파일 모드 정의이고, `configmap.yaml`은 그 정의를 그대로 담은 Kubernetes ConfigMap이다.
플래그를 실제로 쓰는 앱이 생기면 이 ConfigMap을 `peaket.json` 파일로 마운트해
`@peaket/platform/flags`의 `createReleaseFlags({ configPath })`로 읽는다. 정의가 깨지면 코드 기본값(꺼짐)으로 동작한다.

## 적용

```bash
kubectl apply -f deploy/envs/local/flags/configmap.yaml -n <네임스페이스>
```

## 규칙

- 플래그마다 `metadata.owner`·`metadata.expiresAt`(YYYY-MM-DD)가 있고 `defaultVariant`는 `off`여야 한다.
- 100% 공개 뒤 30일 [가정] 안에 코드와 함께 지운다. 만료일이 지난 플래그는 `release-flags.mjs`가 경고한다.
- 이 폴더는 로컬 전용이다. `demo`·`staging`·`prod`에는 플래그 파일을 두지 않는다(`--local-only`가 막는다).
- `peaket.json`을 고치면 같은 커밋에서 `configmap.yaml`의 `data."peaket.json"`도 고친다. 검사기가 둘을 대조한다.
