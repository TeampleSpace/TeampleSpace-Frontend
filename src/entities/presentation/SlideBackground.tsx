import { useId, useState } from 'react'
import type { Background } from './schema.ts'
import { gradientLine } from './gradient.ts'
import styles from './SlideRenderer.module.css'

// 슬라이드 배경. 모든 요소 아래에 캔버스 크기로 그린다. 없으면 캔버스의 흰 바탕이 보인다
export function SlideBackground({ background, width, height }: { background?: Background; width: number; height: number }) {
  const gradientId = useId()
  const [broken, setBroken] = useState<string>()
  if (!background) return null
  if (background.type === 'color') return <div className={styles.background} data-background="color" style={{ background: background.color }} />
  if (background.type === 'gradient') {
    return (
      <svg className={styles.background} data-background="gradient" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" {...gradientLine(width, height, background.angle)}>
            <stop offset="0%" stopColor={background.startColor} />
            <stop offset="100%" stopColor={background.endColor} />
          </linearGradient>
        </defs>
        <rect width={width} height={height} fill={`url(#${gradientId})`} />
      </svg>
    )
  }
  // 읽지 못한 이미지는 흰 바탕으로 둔다
  if (broken === background.url) return null
  return <img className={styles.background} data-background="image" src={background.url} alt="" draggable={false}
    style={{ objectFit: background.fit ?? 'cover' }} onError={() => setBroken(background.url)} />
}
