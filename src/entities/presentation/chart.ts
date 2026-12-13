import { z } from 'zod'

// 계약 ChartContent, ChartSeries, ChartStyle을 옮긴 형식과 한도다
// 기준은 contracts/schemas/document.schema.json이고 schema.ts와 서로 가져오지 않도록 공통 형식은 여기에 따로 둔다

export const CHART_LIMITS = {
  categories: 20,
  series: 6,
  categoryName: 50,
  seriesName: 50,
  title: 100,
  palette: 12,
  fontFamily: 100,
  fontSize: 400,
  // 값의 절댓값은 이 수보다 작아야 한다
  bound: 1_000_000_000_000,
} as const

const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/)
// 글자 수는 코드 포인트로 센다
const within = (max: number) => (text: string) => [...text].length <= max
const text = (max: number) => z.string().refine(within(max))
const value = z.number().refine((number) => Math.abs(number) < CHART_LIMITS.bound)

export const chartSeriesSchema = z.looseObject({
  name: text(CHART_LIMITS.seriesName),
  values: z.array(value).min(1).max(CHART_LIMITS.categories),
})
export type ChartSeries = z.infer<typeof chartSeriesSchema>

export const chartKinds = ['bar', 'line', 'pie'] as const
export type ChartKind = (typeof chartKinds)[number]

// 계열마다 값 수가 항목 수와 같아야 하고 원은 첫 계열 값이 모두 0 이상이어야 한다
export const chartContentSchema = z
  .looseObject({
    kind: z.enum(chartKinds),
    categories: z.array(text(CHART_LIMITS.categoryName).min(1)).min(1).max(CHART_LIMITS.categories),
    series: z.array(chartSeriesSchema).min(1).max(CHART_LIMITS.series),
    title: text(CHART_LIMITS.title).optional(),
  })
  .superRefine((content, context) => {
    content.series.forEach((series, index) => {
      if (series.values.length !== content.categories.length) {
        context.addIssue({ code: 'custom', path: ['series', index, 'values'], message: '계열의 값 수가 항목 수와 같아야 한다' })
      }
    })
    if (content.kind === 'pie' && content.series[0]?.values.some((number) => number < 0)) {
      context.addIssue({ code: 'custom', path: ['series', 0, 'values'], message: '원 차트의 값은 0 이상이어야 한다' })
    }
  })
export type ChartContent = z.infer<typeof chartContentSchema>

export const chartStyleSchema = z.looseObject({
  fontFamily: text(CHART_LIMITS.fontFamily).min(1),
  fontSize: z.number().positive().max(CHART_LIMITS.fontSize),
  color,
  palette: z.array(color).min(1).max(CHART_LIMITS.palette),
  showLegend: z.boolean().optional(),
  showValues: z.boolean().optional(),
  opacity: z.number().min(0).max(1).optional(),
  shadow: z
    .object({
      color,
      blur: z.number().min(0).max(100),
      offsetX: z.number().min(-100).max(100),
      offsetY: z.number().min(-100).max(100),
      opacity: z.number().min(0).max(1),
    })
    .optional(),
  locked: z.boolean().optional(),
  groupId: z.string().optional(),
  flipX: z.boolean().optional(),
  flipY: z.boolean().optional(),
})
export type ChartStyle = z.infer<typeof chartStyleSchema>

// 새 차트의 기본값. 팔레트는 계열 순서대로 쓰고 모자라면 처음부터 다시 쓴다
export const defaultChartStyle: ChartStyle = {
  fontFamily: 'Pretendard',
  fontSize: 14,
  color: '#1C1C1A',
  palette: ['#42618B', '#C45C26', '#3F8F6B', '#B8923A', '#7A5C9E', '#5C8FA8'],
}

export const defaultChartContent: ChartContent = {
  kind: 'bar',
  categories: ['항목 1', '항목 2', '항목 3'],
  series: [{ name: '계열 1', values: [10, 20, 30] }],
}

// 한도를 넘는 입력을 막을 때 보이는 이유. 통과하면 null이다
export function nameProblem(name: string, max: number, empty = false): string | null {
  if (empty && name.trim() === '') return '이름은 비워 둘 수 없어요'
  return [...name].length > max ? `${max}자까지 쓸 수 있어요` : null
}

export function valueProblem(text: string): string | null {
  const trimmed = text.trim()
  if (trimmed === '') return '값을 입력해 주세요'
  const number = Number(trimmed)
  if (!Number.isFinite(number)) return '숫자만 쓸 수 있어요'
  return Math.abs(number) >= CHART_LIMITS.bound ? '값은 절댓값이 1조보다 작아야 해요' : null
}
