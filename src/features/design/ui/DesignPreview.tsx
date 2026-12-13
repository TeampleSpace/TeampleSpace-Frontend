import type { CSSProperties } from 'react'
import styles from './DesignPage.module.css'

export type SlideExample = { title: string; lines: string[] }
export type PreviewStyle = { backgroundColor: string; headingColor: string; font?: string; templateKey?: string }

// 갤러리 앞쪽 템플릿과 같은 발표 주제로 보여 준다
const sample: SlideExample = {
  title: '캠퍼스 일회용품, 줄일 수 있을까',
  lines: ['학생 설문과 현장 조사로 교내 사용 실태를 살펴봅니다.', '일회용품을 많이 쓰는 장소와 이유를 정리합니다.', '줄일 수 있는 방법과 실행 계획을 제안합니다.'],
}

export function DesignPreview({ projectName, slide = sample, preview, variant = 'full' }: {
  projectName?: string
  slide?: SlideExample
  preview: PreviewStyle
  variant?: 'full' | 'thumbnail' | 'detail'
}) {
  const palette: CSSProperties & { '--slide-heading': string } = {
    backgroundColor: preview.backgroundColor,
    fontFamily: preview.font,
    '--slide-heading': preview.headingColor,
  }
  return <div className={`${styles.slideFrame} ${styles[variant]}`} aria-hidden={variant === 'thumbnail' || undefined}>
    <div className={styles.slide} data-template={preview.templateKey} style={palette}>
      <div className={styles.slideTitleBlock}>
        {projectName && <p className={styles.slideContext}>{projectName}</p>}
        <p className={styles.slideTitle}>{slide.title}</p>
      </div>
      {!!slide.lines.length && <ul className={styles.slideBody}>{slide.lines.slice(0, 3).map((line, index) => <li key={index}>{line}</li>)}</ul>}
    </div>
  </div>
}
