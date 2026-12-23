// CMP-042 CameraView(카메라 뷰파인더). 정본: docs/design/d3 SCR-034·036·052, 키트 21절(.viewfinder·.vf-frame).
// - 어두운 면 위에 네모 모서리를 그린다. 카메라 영상은 부르는 쪽이 media로 넣으면 네모와 안내 글 뒤에 깔린다.
//   카메라를 켜고 끄는 일과 디코딩은 스캐너 앱이 한다(docs/frontend.md §5.5).
// - 안내 글이 있으면 children으로 넣는다. 안내 글 없이 그림으로만 둘 때는 asImage로 role="img"와 이름을 단다.
import type { CSSProperties, ReactNode } from "react";
import { cx } from "../../lib/cx";

export interface CameraViewProps {
  /** 화면 낭독기가 읽을 이름(예: '카메라 뷰파인더') */
  label: string;
  /** 네모 한 변(px). 기본은 키트 값(폭의 62%, 최대 260) */
  frameWidth?: number;
  /** 안내 글 없이 그림 하나로 둘 때 */
  asImage?: boolean;
  /** 네모 뒤에 까는 영상(video 요소). 자리를 가득 채우게 스스로 크기를 정한다. 화면 낭독기에는 숨긴다 */
  media?: ReactNode;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

/** 밝은 영상 위에서도 안내 글이 읽히게 뒤를 어둡게 깐다 */
const captionOnMedia: CSSProperties = { position: "relative", padding: "2px 12px", borderRadius: 8, background: "rgb(26 28 32 / 0.72)" };

export function CameraView({ label, frameWidth, asImage = false, media, className, style, children }: CameraViewProps) {
  return (
    <div
      className={cx("viewfinder", className)}
      style={style}
      role={asImage ? "img" : undefined}
      aria-label={asImage ? label : undefined}
    >
      {media ? (
        <div aria-hidden="true" style={{ position: "absolute", inset: 0 }}>
          {media}
        </div>
      ) : null}
      {asImage ? null : <span className="sr-only">{label}</span>}
      <div className="vf-frame" style={frameWidth !== undefined ? { width: frameWidth } : undefined} />
      {media && children ? <div style={captionOnMedia}>{children}</div> : children}
    </div>
  );
}
