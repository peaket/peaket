// 부스 코드(SCR-052)와 기기 등록 코드(SCR-036)를 카메라로 읽는 칸. 화면을 열면 바로 읽고, 틀린 QR은 알린 뒤 계속 읽는다.
// 손으로 넣는 길이 늘 있으므로 카메라를 못 쓰는 것은 오류(alert)가 아니라 상태(status)로 알린다.
import { CameraView } from "@peaket/ds/CameraView";
import { useRef, useState, type CSSProperties } from "react";
import { useCamera } from "../model/use-camera";
import { useQrReader, useScanWorker } from "../model/use-qr-reader";

export function CodeCamera({
  label,
  guide,
  wrongQrText,
  parse,
  onCode,
  enabled = true,
  paused = false,
  frameWidth,
  style,
}: {
  label: string;
  /** 네모 아래 안내 글 */
  guide: string;
  /** 모양이 틀린 QR을 읽었을 때의 글 */
  wrongQrText: string;
  parse(raw: string): string | undefined;
  /** 새 코드를 읽을 때마다 한 번. 같은 코드는 계속 대고 있어도 다시 부르지 않는다 */
  onCode(code: string): void;
  enabled?: boolean;
  /** 카메라는 켜 둔 채 읽기만 멈춘다 */
  paused?: boolean;
  frameWidth: number;
  style?: CSSProperties;
}) {
  const worker = useScanWorker();
  const camera = useCamera(enabled && !worker.broken);
  const [wrongQr, setWrongQr] = useState(false);
  const readCodes = useRef(new Set<string>());

  useQrReader({
    video: camera.video,
    worker,
    reading: enabled && camera.status === "live" && !paused,
    onRead: (raw) => {
      const code = parse(raw);
      setWrongQr(code === undefined);
      if (code === undefined || readCodes.current.has(code)) return;
      readCodes.current.add(code);
      onCode(code);
    },
  });

  const failed = worker.broken || camera.status === "denied" || camera.status === "broken";
  const notice = () => {
    if (worker.broken) return "이 기기에서는 QR을 읽을 수 없습니다. 코드를 직접 넣어 주세요";
    if (camera.status === "waiting") return "카메라 권한을 허용하면 QR을 읽습니다";
    if (camera.status === "denied") return "카메라 권한이 없습니다. 권한을 허용하거나 코드를 직접 넣어 주세요";
    if (camera.status === "broken") return "카메라를 쓸 수 없습니다. 코드를 직접 넣어 주세요";
    return wrongQr ? wrongQrText : null;
  };
  return (
    <div className="col" style={{ gap: 8 }}>
      <CameraView
        label={label}
        frameWidth={frameWidth}
        style={{ alignContent: "center", rowGap: 8, borderRadius: 12, ...style }}
        media={<video ref={camera.videoRef} autoPlay playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
      >
        <p className="t-md fw-b" style={{ textAlign: "center" }}>
          {guide}
        </p>
      </CameraView>
      <p className="t-sm fw-b" role="status">
        {notice()}
      </p>
      {failed ? (
        <button className="btn btn-outline btn-block" type="button" style={{ minHeight: 44 }} onClick={worker.broken ? worker.retry : camera.retry}>
          <i className="ic ic-refresh" aria-hidden="true" />
          카메라 다시 켜기
        </button>
      ) : null}
    </div>
  );
}
