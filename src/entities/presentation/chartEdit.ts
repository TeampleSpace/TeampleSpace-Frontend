import { CHART_LIMITS, nameProblem, valueProblem, type ChartContent, type ChartKind, type ChartStyle } from './chart.ts'

// 차트 편집 동작. 한도를 넘거나 계약에 어긋나면 바꾸지 않고 이유를 돌려준다
export type Edit<T = ChartContent> = { value: T } | { reason: string }
const ok = <T>(value: T): Edit<T> => ({ value })

export function setKind(content: ChartContent, kind: ChartKind): Edit {
  if (kind === 'pie' && content.series[0].values.some((value) => value < 0)) {
    return { reason: '첫 계열에 음수 값이 있어 원 차트로 바꿀 수 없어요' }
  }
  return ok({ ...content, kind })
}

export function setTitle(content: ChartContent, title: string): Edit {
  const reason = nameProblem(title, CHART_LIMITS.title)
  if (reason) return { reason: '제목은 ' + reason }
  const { title: _, ...rest } = content
  return ok(title === '' ? rest : { ...rest, title })
}

export function addCategory(content: ChartContent): Edit {
  if (content.categories.length >= CHART_LIMITS.categories) return { reason: `항목은 ${CHART_LIMITS.categories}개까지 넣을 수 있어요` }
  return ok({
    ...content,
    categories: [...content.categories, `항목 ${content.categories.length + 1}`],
    series: content.series.map((series) => ({ ...series, values: [...series.values, 0] })),
  })
}

export function removeCategory(content: ChartContent, index: number): Edit {
  if (content.categories.length <= 1) return { reason: '항목은 하나 이상 있어야 해요' }
  const drop = <T>(list: T[]) => list.filter((_, at) => at !== index)
  return ok({ ...content, categories: drop(content.categories), series: content.series.map((series) => ({ ...series, values: drop(series.values) })) })
}

export function addSeries(content: ChartContent): Edit {
  if (content.series.length >= CHART_LIMITS.series) return { reason: `계열은 ${CHART_LIMITS.series}개까지 넣을 수 있어요` }
  return ok({ ...content, series: [...content.series, { name: `계열 ${content.series.length + 1}`, values: content.categories.map(() => 0) }] })
}

export function removeSeries(content: ChartContent, index: number): Edit {
  if (content.series.length <= 1) return { reason: '계열은 하나 이상 있어야 해요' }
  const series = content.series.filter((_, at) => at !== index)
  if (content.kind === 'pie' && series[0].values.some((value) => value < 0)) return { reason: '남는 첫 계열에 음수 값이 있어 지울 수 없어요' }
  return ok({ ...content, series })
}

export function renameCategory(content: ChartContent, index: number, name: string): Edit {
  const reason = nameProblem(name, CHART_LIMITS.categoryName, true)
  if (reason) return { reason: '항목 이름은 ' + reason }
  return ok({ ...content, categories: content.categories.map((old, at) => (at === index ? name : old)) })
}

// 계열 이름은 비워 둘 수 있다. 빈 이름은 범례에서 빠진다
export function renameSeries(content: ChartContent, index: number, name: string): Edit {
  const reason = nameProblem(name, CHART_LIMITS.seriesName)
  if (reason) return { reason: '계열 이름은 ' + reason }
  return ok({ ...content, series: content.series.map((old, at) => (at === index ? { ...old, name } : old)) })
}

export function setValue(content: ChartContent, seriesIndex: number, categoryIndex: number, text: string): Edit {
  const reason = valueProblem(text)
  if (reason) return { reason }
  const number = Number(text.trim())
  if (content.kind === 'pie' && seriesIndex === 0 && number < 0) return { reason: '원 차트의 값은 0 이상이어야 해요' }
  return ok({
    ...content,
    series: content.series.map((series, at) =>
      at === seriesIndex ? { ...series, values: series.values.map((old, index) => (index === categoryIndex ? number : old)) } : series),
  })
}

// 팔레트는 모자라면 처음부터 다시 쓰므로, 모자란 칸을 고치면 먼저 같은 색으로 채워 늘린다
export function setPaletteColor(style: ChartStyle, index: number, color: string): Edit<ChartStyle> {
  if (index >= CHART_LIMITS.palette) return { reason: `색은 ${CHART_LIMITS.palette}가지까지 따로 정할 수 있어요` }
  const palette = Array.from({ length: Math.max(index + 1, style.palette.length) }, (_, at) => style.palette[at % style.palette.length])
  palette[index] = color
  return ok({ ...style, palette })
}
