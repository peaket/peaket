// 이미지 줄의 작은 그림. 누르면 크게 본다(부르는 쪽이 ImageViewer를 연다). 고르는 줄과 올라간 줄이 함께 쓴다.
export interface ImageThumbProps {
  src: string;
  /** 어느 그림인지(파일 이름이나 대체 텍스트) */
  name: string;
  width: number;
  height: number;
  onOpen: () => void;
}

export function ImageThumb({ src, name, width, height, onOpen }: ImageThumbProps) {
  return (
    <button type="button" aria-label={`${name} 크게 보기`} aria-haspopup="dialog" onClick={onOpen} style={{ flex: 'none', padding: 0, border: 0, background: 'none', borderRadius: 'var(--r-sm)', cursor: 'zoom-in' }}>
      <img src={src} alt="" width={width} height={height} loading="lazy" style={{ display: 'block', width, height, objectFit: 'cover', borderRadius: 'var(--r-sm)' }} />
    </button>
  );
}
