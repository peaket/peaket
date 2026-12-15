# F-08-1 실행 `2026-12-11-f081-lab-net-r1`

**가지 쪽 랩으로 잰 참고값, develop 랩으로 다시 재야 함**(2026-12-14 통합, 감독 결정).

- 이 실행은 가지 `measure/f08-window-2026-12-11`의 좌석맵 랩(`seats/warm.mjs`)으로 쟀다. 그 랩은 develop에 들이지 않았고, develop의 랩은 F-08-1-preload(`tools/web-checks/seats/preload.mjs`, R-1023)다.
- 가지에서 적은 원본 기록(`notes`의 'FE-T10 통과'와 `verdict: pass`)은 2026-12-14 통합 때 고치지 않았다. 2026-12-16 INT-04에서 장부 표가 FE-T10 공식 통과로 읽히지 않도록 `manifest.json`의 `verdict: pass`와 `notes` 원문은 그대로 두고 `valid: false`·`invalid_reason: "가지 쪽 랩 참고값, develop 랩 재측정 필요"`로 바로잡아 표에 `무효(가지 쪽 랩 참고값, develop 랩 재측정 필요)`로 싣고 `SHA256SUMS`를 다시 맞췄다. `notes`의 'FE-T10 통과'는 가지에서 적은 원본 기록이며 FE-T10의 공식 통과로 쓰지 않는다.
- 보고: `docs/review/measurements/F-08-1.md` §7.
