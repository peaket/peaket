// SCR-036의 기기 등록, 경로 /enroll(실제 연결). d5에 따로 화면이 없어 SCR-036의 '기기 등록' 상태를 그린다.
// 등록 QR을 찍으면 입력 칸만 채우고, 등록은 사람이 [기기 등록]을 눌러야 보낸다. 코드는 화면 상태에만 두고 저장하지 않는다.
import { ScannerStatusStrip } from "@peaket/ds/ScannerShell";
import { useState } from "react";
import { SCANNER_API_ORIGIN } from "../../../shared/api/config";
import { DeviceLoginError, enrollDevice } from "../../../shared/api/device-login";
import { enrollWithNewDeviceKey } from "../../../shared/api/key-store";
import { enrollmentCodeFromQr } from "../../../shared/api/qr-codes";
import { useScannerLayout } from "../../../shared/lib/layout";
import { navigate, useLocation } from "../../../shared/lib/router";
import { CodeCamera } from "../../../features/ticket-scan";
import { DeviceBadge, EnrollBlock, LoginFrame, StateCard } from "./login-parts";

type EnrollStatus = { kind: "idle" } | { kind: "busy" } | { kind: "limited" } | { kind: "failed"; message: string };

export function EnrollScreen({ initialCode }: { initialCode: string }) {
  const { search } = useLocation();
  const layout = useScannerLayout(search);
  const t = layout === "t";
  const [code, setCode] = useState(initialCode);
  const [status, setStatus] = useState<EnrollStatus>({ kind: "idle" });

  const submit = async () => {
    if (status.kind === "busy" || code.trim() === "") return;
    setStatus({ kind: "busy" });
    try {
      // 재등록은 새 키를 만든다. 등록이 실패하면 옛 키를 그대로 두고 저장하지 않는다(C1-12)
      await enrollWithNewDeviceKey({ enroll: async (key) => void (await enrollDevice({ origin: SCANNER_API_ORIGIN, key, code })) });
      navigate("/login?live=1");
    } catch (error) {
      const limited = error instanceof DeviceLoginError && error.code === "rate_limited";
      setStatus(limited ? { kind: "limited" } : { kind: "failed", message: error instanceof DeviceLoginError ? error.message : "스캐너 서버에 닿지 못했습니다. 연결을 확인한 뒤 다시 눌러 주세요" });
    }
  };

  return (
    <LoginFrame
      layout={layout}
      strip={
        <ScannerStatusStrip
          extra={
            <>
              <span className="who">
                <i className="ic ic-device ic-16" aria-hidden="true" />
                스캐너
              </span>
              <DeviceBadge state="unregistered" />
            </>
          }
        />
      }
    >
      {status.kind === "limited" ? (
        <StateCard layout={layout} tone="warning" icon="clock" title="잠시 뒤 다시 시도하세요" headingId="h-enl" wide>
          <p className={t ? "t-lg fw-m" : "t-md"}>등록 시도가 많아 10분 동안 막았습니다</p>
          <button className="btn btn-outline btn-lg btn-block" type="button" onClick={() => setStatus({ kind: "idle" })}>
            등록 코드 다시 넣기
          </button>
        </StateCard>
      ) : (
        <EnrollBlock
          layout={layout}
          camera={
            <CodeCamera
              label="기기 등록 QR을 찍는 카메라 화면"
              guide="기기 등록 QR을 네모 안에 맞춰 주세요"
              wrongQrText="기기 등록 QR이 아닙니다"
              parse={enrollmentCodeFromQr}
              onCode={setCode}
              paused={status.kind === "busy"}
              frameWidth={t ? 170 : 140}
              style={{ height: t ? 260 : 220 }}
            />
          }
          code={code}
          onCode={setCode}
          onSubmit={() => void submit()}
          busy={status.kind === "busy"}
          error={status.kind === "failed" ? status.message : undefined}
        />
      )}
    </LoginFrame>
  );
}
