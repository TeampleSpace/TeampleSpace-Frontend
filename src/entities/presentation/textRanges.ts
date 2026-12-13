import type { TextElement, TextRange } from './schema.ts'

type Content = TextElement['content']
// 구간에서 위치를 뺀 서식
export type Format = Omit<TextRange, 'start' | 'end'>
export type FormatToggle = 'bold' | 'italic' | 'underline' | 'strike'

// 서버와 같은 상한이다
export const maxRanges = 200

const formatOf = ({ start: _start, end: _end, ...format }: TextRange): Format => format

// 서식이 같은지 비교하는 열쇠. 없거나 거짓인 값은 서식이 없는 것으로 본다
export function formatKey(format: Format): string {
  const set = Object.entries(format).filter(([, value]) => value !== undefined && value !== false)
  return JSON.stringify(set.sort(([a], [b]) => (a < b ? -1 : 1)))
}

// 시작 순으로 놓고 겹치는 뒤 구간은 앞 구간 끝부터로 줄인다. 서식 없는 구간은 빼고 맞닿은 같은 서식은 합친다
export function tidyRanges(ranges: TextRange[], length: number): TextRange[] {
  const clamp = (value: number) => Math.max(0, Math.min(length, value))
  const sorted = ranges
    .map((range) => ({ ...range, start: clamp(range.start), end: clamp(range.end) }))
    .sort((a, b) => a.start - b.start)
  const tidy: TextRange[] = []
  for (const range of sorted) {
    const last = tidy.at(-1)
    const start = last ? Math.max(range.start, last.end) : range.start
    const key = formatKey(formatOf(range))
    if (start >= range.end || key === '[]') continue
    if (last && last.end === start && formatKey(formatOf(last)) === key) last.end = range.end
    else tidy.push({ ...range, start })
  }
  return tidy
}

// 글을 서식이 같은 토막으로 나눈다. 서식 구간이 없는 토막은 range가 없다
export function segments({ text, ranges = [] }: Content): { text: string; range?: TextRange }[] {
  const parts: { text: string; range?: TextRange }[] = []
  let at = 0
  for (const range of ranges) {
    if (range.start > at) parts.push({ text: text.slice(at, range.start) })
    if (range.end > Math.max(at, range.start)) parts.push({ text: text.slice(Math.max(at, range.start), range.end), range })
    at = Math.max(at, range.end)
  }
  if (at < text.length) parts.push({ text: text.slice(at) })
  return parts
}

// 고른 자리 [start, end)가 모두 이 서식인지
export function covers({ ranges = [] }: Content, start: number, end: number, key: FormatToggle): boolean {
  const covered = ranges.reduce((sum, range) => sum + (range[key] ? Math.max(0, Math.min(end, range.end) - Math.max(start, range.start)) : 0), 0)
  return end > start && covered >= end - start
}

// 고른 자리의 서식을 바꾼 구간 목록. 값이 undefined면 그 서식을 뺀다. 상한을 넘으면 undefined다
export function restyle(content: Content, start: number, end: number, change: Format): TextRange[] | undefined {
  const ranges = content.ranges ?? []
  const length = content.text.length
  const cuts = [...new Set([0, length, start, end, ...ranges.flatMap((range) => [range.start, range.end])])]
    .filter((cut) => cut >= 0 && cut <= length)
    .sort((a, b) => a - b)
  const pieces = cuts.slice(0, -1).map((from, index) => {
    const to = cuts[index + 1]
    const owner = ranges.find((range) => range.start <= from && to <= range.end)
    const inside = from >= start && to <= end
    return { ...(owner ? formatOf(owner) : {}), ...(inside ? change : {}), start: from, end: to }
  })
  const next = tidyRanges(pieces, length)
  return next.length > maxRanges ? undefined : next
}

// 굵게, 기울임처럼 켜고 끄는 서식. 고른 자리가 모두 켜져 있으면 끄고 아니면 켠다
export function toggled(content: Content, start: number, end: number, key: FormatToggle) {
  return restyle(content, start, end, { [key]: covers(content, start, end, key) ? undefined : true })
}

// 글이 바뀐 자리 앞의 위치는 두고 뒤의 위치는 바뀐 길이만큼 옮긴다
export function shifted(old: string, text: string, at: number) {
  let head = 0
  while (head < old.length && head < text.length && old[head] === text[head]) head++
  let tail = 0
  while (tail < old.length - head && tail < text.length - head && old[old.length - 1 - tail] === text[text.length - 1 - tail]) tail++
  return at <= head ? at : at >= old.length - tail ? at + text.length - old.length : head
}
