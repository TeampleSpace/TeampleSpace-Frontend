// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react'
import { expect, test } from 'vitest'
import { SlideBackground } from './SlideBackground.tsx'
import { gradientLine } from './gradient.ts'

test('그라디언트 선은 CSS 각도처럼 0도는 아래에서 위, 90도는 왼쪽에서 오른쪽이고 네 꼭짓점을 덮는다', () => {
  const ends = (angle: number) => Object.values(gradientLine(1280, 720, angle)).map(Math.round)
  expect(ends(90)).toEqual([0, 360, 1280, 360])
  expect(ends(0)).toEqual([640, 720, 640, 0])
  // 45도는 대각선 길이의 투영만큼 늘어난다
  const diagonal = gradientLine(1280, 720, 45)
  expect(Math.hypot(diagonal.x2 - diagonal.x1, diagonal.y2 - diagonal.y1)).toBeCloseTo((1280 + 720) / Math.SQRT2)
})

test('배경 종류마다 캔버스를 덮어 그리고 없거나 읽지 못한 이미지는 흰 바탕으로 둔다', () => {
  const { container, rerender } = render(<SlideBackground width={1280} height={720} />)
  expect(container.innerHTML).toBe('')
  rerender(<SlideBackground width={1280} height={720} background={{ type: 'color', color: '#1C1C1A' }} />)
  expect((container.firstChild as HTMLElement).style.background).toBe('rgb(28, 28, 26)')
  rerender(<SlideBackground width={1280} height={720} background={{ type: 'gradient', startColor: '#000000', endColor: '#FFFFFF', angle: 90 }} />)
  const gradient = container.querySelector('linearGradient')!
  expect(Math.round(Number(gradient.getAttribute('x2')))).toBe(1280)
  expect(container.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 1280 720')
  rerender(<SlideBackground width={1280} height={720} background={{ type: 'image', fileObjectId: 'f', url: '/a.png' }} />)
  const image = container.querySelector('img')!
  expect(image.style.objectFit).toBe('cover')
  rerender(<SlideBackground width={1280} height={720} background={{ type: 'image', fileObjectId: 'f', url: '/a.png', fit: 'contain' }} />)
  expect(container.querySelector('img')!.style.objectFit).toBe('contain')
  fireEvent.error(container.querySelector('img')!)
  expect(container.querySelector('img')).toBeNull()
})
