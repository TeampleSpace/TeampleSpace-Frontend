import type { ChartContent, ChartStyle } from './chart.ts'

// 차트를 그리는 계산이다. 기준은 공유 노트 table-chart-render.md이고 길이는 모두 문서 단위다
// 결과는 SVG로 그대로 옮길 수 있는 표식 목록이라 화면과 시험이 같은 값을 본다

export type Measure = (text: string, size: number, weight: number) => number

export type Mark =
  // y는 글줄의 세로 가운데다
  | { type: 'text'; x: number; y: number; text: string; size: number; weight: 400 | 600; anchor: 'start' | 'middle' | 'end' }
  | { type: 'rect'; x: number; y: number; width: number; height: number; color: string }
  | { type: 'line'; x1: number; y1: number; x2: number; y2: number; color: string; opacity: number }
  | { type: 'polyline'; points: [number, number][]; color: string }
  | { type: 'circle'; cx: number; cy: number; r: number; color: string; fill: boolean; opacity: number }
  | { type: 'path'; d: string; color: string }

const PAD = 16
const ELLIPSIS = '…'

// 글자 너비 대신 쓰는 어림값이다. 한글과 한자는 글자 크기만큼, 나머지는 0.55배로 본다
export const estimateWidth: Measure = (text, size) =>
  [...text].reduce((sum, char) => sum + ((char.codePointAt(0) ?? 0) >= 0x1100 ? size : size * 0.55), 0)

// 너비를 넘으면 끝을 줄여 말줄임표를 붙인다
export function fit(text: string, max: number, size: number, weight: number, measure: Measure): string {
  if (max <= 0) return ''
  if (measure(text, size, weight) <= max) return text
  const chars = [...text]
  while (chars.length > 0) {
    chars.pop()
    const cut = chars.join('') + ELLIPSIS
    if (measure(cut, size, weight) <= max) return cut
  }
  return ''
}

const clean = (text: string) => text.replace(/^-0(\.0+)?$/, (_, tail = '') => '0' + tail)

export function formatTick(value: number, decimals: number): string {
  return clean(value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }))
}

// 값 글자는 소수 둘째 자리까지 쓰고 끝의 0은 뺀다
export function formatValue(value: number): string {
  return clean(value.toLocaleString('en-US', { maximumFractionDigits: 2 }))
}

// 눈금 간격은 1, 2, 5, 10에 10의 거듭제곱을 곱한 값이다
export function axisOf(values: number[]) {
  const low = Math.min(0, ...values)
  let high = Math.max(0, ...values)
  if (high === low) high = 1
  const raw = (high - low) / 4
  const exp = Math.floor(Math.log10(raw))
  const ratio = raw / 10 ** exp
  const multiple = ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10
  const decimals = Math.max(0, -(exp + (multiple === 10 ? 1 : 0)))
  const round = (number: number) => Number(number.toFixed(decimals + 1))
  const step = round(multiple * 10 ** exp)
  const min = round(Math.floor(low / step + 1e-9) * step)
  const max = round(Math.ceil(high / step - 1e-9) * step)
  const count = Math.round((max - min) / step)
  const ticks = Array.from({ length: count + 1 }, (_, index) => round(min + index * step))
  return { min, max, step, decimals, ticks }
}

const round3 = (number: number) => Number(number.toFixed(3))

function legendMarks(names: { name: string; index: number }[], style: ChartStyle, width: number, measure: Measure) {
  const size = style.fontSize
  const swatch = size * 0.7
  const lines: { name: string; index: number; text: string; width: number }[][] = [[]]
  let used = 0
  for (const { name, index } of names) {
    const text = fit(name, width - swatch - 6, size, 400, measure)
    const item = { name, index, text, width: swatch + 6 + measure(text, size, 400) }
    const line = lines[lines.length - 1]
    if (line.length > 0 && used + 16 + item.width > width) {
      // 두 줄까지만 그리고 남는 항목은 그리지 않는다
      if (lines.length === 2) break
      lines.push([item])
      used = item.width
    } else {
      line.push(item)
      used += (line.length > 1 ? 16 : 0) + item.width
    }
  }
  return { lines, swatch, lineHeight: size * 1.6 }
}

export function chartMarks(
  content: ChartContent,
  style: ChartStyle,
  width: number,
  height: number,
  measure: Measure = estimateWidth,
): Mark[] {
  const marks: Mark[] = []
  const size = style.fontSize
  const area = { x: PAD, y: PAD, w: Math.max(0, width - PAD * 2), h: Math.max(0, height - PAD * 2) }
  const palette = style.palette
  const paint = (index: number) => palette[index % palette.length]
  let top = area.y
  let bottom = area.y + area.h

  if (content.title) {
    const titleSize = size * 1.25
    const lineHeight = titleSize * 1.4
    marks.push({ type: 'text', x: area.x, y: top + lineHeight / 2, text: fit(content.title, area.w, titleSize, 600, measure), size: titleSize, weight: 600, anchor: 'start' })
    top += lineHeight + 8
  }

  // 범례는 막대와 선은 계열, 원은 항목이다. 이름이 빈 것은 빼되 색은 빼기 전의 순서로 정한다
  const names = (content.kind === 'pie' ? content.categories : content.series.map((series) => series.name))
    .map((name, index) => ({ name, index }))
    .filter((item) => item.name !== '')
  if (style.showLegend !== false && names.length > 0) {
    const { lines, swatch, lineHeight } = legendMarks(names, style, area.w, measure)
    const first = bottom - lines.length * lineHeight
    lines.forEach((line, row) => {
      const total = line.reduce((sum, item) => sum + item.width, 0) + (line.length - 1) * 16
      let x = area.x + (area.w - total) / 2
      const middle = first + row * lineHeight + lineHeight / 2
      for (const item of line) {
        marks.push({ type: 'rect', x, y: middle - swatch / 2, width: swatch, height: swatch, color: paint(item.index) })
        marks.push({ type: 'text', x: x + swatch + 6, y: middle, text: item.text, size, weight: 400, anchor: 'start' })
        x += item.width + 16
      }
    })
    bottom = first - 8
  }
  const plot = { x: area.x, y: top, w: area.w, h: Math.max(0, bottom - top) }

  if (content.kind === 'pie') {
    pieMarks(marks, content, style, plot, paint)
    return marks
  }
  axisMarks(marks, content, style, plot, measure, paint)
  return marks
}

type Box = { x: number; y: number; w: number; h: number }

function pieMarks(marks: Mark[], content: ChartContent, style: ChartStyle, plot: Box, paint: (index: number) => string) {
  const diameter = Math.min(plot.w, plot.h)
  if (diameter <= 0) return
  const r = diameter / 2
  const cx = plot.x + plot.w / 2
  const cy = plot.y + plot.h / 2
  const values = content.categories.map((_, index) => Math.max(0, content.series[0].values[index] ?? 0))
  const total = values.reduce((sum, value) => sum + value, 0)
  if (total === 0) {
    marks.push({ type: 'circle', cx, cy, r, color: style.color, fill: false, opacity: 0.15 })
    return
  }
  // 12시 방향에서 시계 방향으로 항목 순서대로 놓는다
  const point = (turn: number, radius: number) => [round3(cx + radius * Math.sin(turn)), round3(cy - radius * Math.cos(turn))]
  let start = 0
  values.forEach((value, index) => {
    if (value === 0) return
    const share = value / total
    const end = start + share * Math.PI * 2
    if (share >= 0.99999) {
      marks.push({ type: 'circle', cx, cy, r, color: paint(index), fill: true, opacity: 1 })
    } else {
      const [x1, y1] = point(start, r)
      const [x2, y2] = point(end, r)
      marks.push({ type: 'path', d: `M${cx} ${cy}L${x1} ${y1}A${r} ${r} 0 ${share > 0.5 ? 1 : 0} 1 ${x2} ${y2}Z`, color: paint(index) })
    }
    if (style.showValues && share >= 0.05) {
      const [x, y] = point((start + end) / 2, r * 0.65)
      marks.push({ type: 'text', x, y, text: `${Math.round(share * 100)}%`, size: style.fontSize, weight: 400, anchor: 'middle' })
    }
    start = end
  })
}

function axisMarks(marks: Mark[], content: ChartContent, style: ChartStyle, plot: Box, measure: Measure, paint: (index: number) => string) {
  const size = style.fontSize
  const bar = content.kind === 'bar'
  const count = content.categories.length
  const cell = (series: number, index: number) => content.series[series].values[index] ?? 0
  const all = content.series.flatMap((_, series) => content.categories.map((__, index) => cell(series, index)))
  const axis = axisOf(all)
  // 값 글자가 위아래로 넘치지 않게 자리를 비운다
  const room = style.showValues ? size * 1.2 + (bar ? 4 : 6) : 0
  const below = bar && all.some((value) => value < 0) ? room : 0
  const labels = axis.ticks.map((tick) => formatTick(tick, axis.decimals))
  const labelWidth = Math.max(...labels.map((label) => measure(label, size, 400))) + 8
  const graph = {
    x: plot.x + labelWidth,
    y: plot.y + room,
    w: Math.max(0, plot.w - labelWidth),
    h: Math.max(0, plot.h - room - below - size * 1.6),
  }
  const yOf = (value: number) => graph.y + (graph.h * (axis.max - value)) / (axis.max - axis.min)
  const column = graph.w / count

  axis.ticks.forEach((tick, index) => {
    marks.push({ type: 'line', x1: graph.x, y1: yOf(tick), x2: graph.x + graph.w, y2: yOf(tick), color: style.color, opacity: tick === 0 ? 0.4 : 0.15 })
    marks.push({ type: 'text', x: graph.x - 8, y: yOf(tick), text: labels[index], size, weight: 400, anchor: 'end' })
  })
  content.categories.forEach((name, index) => {
    marks.push({
      type: 'text',
      x: graph.x + column * (index + 0.5),
      y: graph.y + graph.h + below + (size * 1.6) / 2,
      text: fit(name, column, size, 400, measure),
      size,
      weight: 400,
      anchor: 'middle',
    })
  })

  const valueText = (x: number, y: number, value: number) =>
    marks.push({ type: 'text', x, y, text: formatValue(value), size, weight: 400, anchor: 'middle' })

  if (bar) {
    // 한 칸의 가운데 70%를 계열 수로 똑같이 나눈다
    const barWidth = (column * 0.7) / content.series.length
    const zero = yOf(0)
    content.series.forEach((_, series) => {
      content.categories.forEach((__, index) => {
        const value = cell(series, index)
        const end = yOf(value)
        const x = graph.x + column * index + column * 0.15 + barWidth * series
        marks.push({ type: 'rect', x, y: Math.min(zero, end), width: barWidth, height: Math.abs(end - zero), color: paint(series) })
        if (style.showValues) valueText(x + barWidth / 2, value >= 0 ? end - 4 - size * 0.6 : end + 4 + size * 0.6, value)
      })
    })
    return
  }
  content.series.forEach((_, series) => {
    const points = content.categories.map((__, index): [number, number] => [graph.x + column * (index + 0.5), yOf(cell(series, index))])
    if (points.length > 1) marks.push({ type: 'polyline', points, color: paint(series) })
    points.forEach(([x, y], index) => {
      marks.push({ type: 'circle', cx: x, cy: y, r: 3, color: paint(series), fill: true, opacity: 1 })
      if (style.showValues) valueText(x, y - 6 - size * 0.6, cell(series, index))
    })
  })
}
