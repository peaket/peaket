# F-08-7 S9 데모 재현 측정(촬영 전 자리, 2026-12-02)

- **상태**: **미실행**. 2026-12-02에 `node tools/local/demo.mjs play --scenarios S9 --video --measure docs/review/measurements/F-08-7-demo-s9.md`를 돌리지 않았다. 이 파일은 그 명령이 촬영 뒤 덮어쓸 자리다.
- **S9는 선택**: 감독 결정 3에 따라 S9(회차 취소·배상)는 시간이 남을 때만 넣는다. 이번에는 S1·S7 촬영도 없어 선택 장면을 먼저 돌릴 이유가 없었다.
- **S9를 안 돌린 까닭**: S9는 E-1 회차를 취소하므로 S1을 다시 찍으려면 시드를 다시 넣어야 한다. S1·S7의 blocker(SCR-001 HTTP 500, S7 콘솔 F-03-4 미확인)가 남아 있어 S9를 먼저 찍지 않았다.
- **다음 명령**(S1·S7을 찍은 뒤 시간이 남을 때):

```bash
node tools/local/demo.mjs seed --reset
node tools/local/demo.mjs play --scenarios S9 --video \
  --measure docs/review/measurements/F-08-7-demo-s9.md
```

- **통과로 세지 않는다**: 이 파일이 비어 있는 동안 S9는 미확인이다. 대본·장면표는 [F-08-7-demo-script.md](F-08-7-demo-script.md) §3.3에 있다.
