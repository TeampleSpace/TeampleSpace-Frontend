import type { CSSProperties } from 'react'
import type { TextElement, TextRange } from './schema.ts'

const decoration = (underline?: boolean, strike?: boolean) =>
  [underline && 'underline', strike && 'line-through'].filter(Boolean).join(' ') || undefined

// 문서의 텍스트 스타일을 화면 스타일로 바꾼다. 렌더러와 입력창이 같은 값을 쓴다
export function textStyle(element: TextElement): CSSProperties {
  const { fontFamily, fontSize, fontWeight, color, align, lineHeight, italic, underline, strike, letterSpacing } = element.style
  return {
    fontFamily: `'${fontFamily}', var(--font-slide)`,
    fontSize,
    fontWeight,
    color,
    textAlign: align,
    lineHeight,
    fontStyle: italic ? 'italic' : undefined,
    textDecorationLine: decoration(underline, strike),
    letterSpacing: letterSpacing ? `${letterSpacing}em` : undefined,
  }
}

// 세로 정렬은 글상자를 세로 줄로 쌓아 맞춘다
export const verticalJustify = { top: 'flex-start', middle: 'center', bottom: 'flex-end' } as const

// 글 한 토막과 그 토막에 걸린 서식 구간의 화면 스타일
export type TextRun = { text: string; style?: CSSProperties }
// 목록이면 줄마다 표식을 단 블록이 되고, 아니면 글 전체가 블록 하나다. indent는 글자 크기에 대한 배수다
export type TextBlock = { marker?: string; indent?: number; runs: TextRun[] }

function rangeStyle(range: TextRange, weight: number): CSSProperties {
  return {
    // 글상자가 이미 700 이상이면 그대로 둔다
    fontWeight: range.bold && weight < 700 ? 700 : undefined,
    fontStyle: range.italic ? 'italic' : undefined,
    textDecorationLine: decoration(range.underline, range.strike),
    color: range.color,
  }
}

// 렌더러와 높이 계산이 같은 블록과 토막으로 글을 그린다
export function textBlocks(element: TextElement): TextBlock[] {
  const { text, ranges = [] } = element.content
  const { list = 'none', fontWeight } = element.style
  const runs: TextRun[] = []
  let at = 0
  for (const range of ranges) {
    if (range.start > at) runs.push({ text: text.slice(at, range.start) })
    runs.push({ text: text.slice(range.start, range.end), style: rangeStyle(range, fontWeight) })
    at = Math.max(at, range.end)
  }
  if (at < text.length) runs.push({ text: text.slice(at) })
  if (list === 'none') return [{ runs }]
  const blocks: TextBlock[] = [{ runs: [] }]
  for (const run of runs) {
    run.text.split('\n').forEach((part, index) => {
      if (index > 0) blocks.push({ runs: [] })
      if (part) blocks[blocks.length - 1].runs.push({ ...run, text: part })
    })
  }
  // 번호가 길어지면 표식 너비를 재지 않고 항목 수로만 들여쓰기를 늘린다. 백엔드 파일 출력과 같은 값이다
  const indent = list === 'number' && blocks.length >= 100 ? 2.5 : list === 'number' && blocks.length >= 10 ? 2 : 1.5
  return blocks.map((block, index) => ({ ...block, indent, marker: list === 'bullet' ? '\u2022' : `${index + 1}.` }))
}
