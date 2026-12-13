import { z } from 'zod'

// 계약 TableContent, TableCell, TableStyle을 옮긴 형식과 한도다
// 기준은 contracts/schemas/document.schema.json이고 schema.ts와 서로 가져오지 않도록 공통 형식은 여기에 따로 둔다

export const TABLE_LIMITS = {
  rows: 20,
  columns: 10,
  cellText: 500,
  fontFamily: 100,
  fontSize: 400,
  // content는 JSON으로 64KB까지다. 바이트로 센다
  contentBytes: 64 * 1024,
} as const

const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/)
const within = (max: number) => (text: string) => [...text].length <= max
const align = z.enum(['left', 'center', 'right'])

// 병합 셀은 없으므로 모르는 키는 받지 않는다
export const tableCellSchema = z.strictObject({
  text: z.string().refine(within(TABLE_LIMITS.cellText)),
  fill: color.nullable().optional(),
  color: color.optional(),
  bold: z.boolean().optional(),
  align: align.optional(),
})
export type TableCell = z.infer<typeof tableCellSchema>

export const contentBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

// 모든 행의 셀 수가 같고 열 너비와 행 높이는 있으면 열 수와 행 수만큼이다
export const tableContentSchema = z
  .looseObject({
    cells: z.array(z.array(tableCellSchema).min(1).max(TABLE_LIMITS.columns)).min(1).max(TABLE_LIMITS.rows),
    columnWidths: z.array(z.number().positive()).optional(),
    rowHeights: z.array(z.number().positive()).optional(),
    headerRow: z.boolean().optional(),
  })
  .superRefine((content, context) => {
    const columns = content.cells[0]?.length ?? 0
    content.cells.forEach((row, index) => {
      if (row.length !== columns) context.addIssue({ code: 'custom', path: ['cells', index], message: '모든 행의 셀 수가 같아야 한다' })
    })
    if (content.columnWidths && content.columnWidths.length !== columns) {
      context.addIssue({ code: 'custom', path: ['columnWidths'], message: '열 너비는 열 수만큼이어야 한다' })
    }
    if (content.rowHeights && content.rowHeights.length !== content.cells.length) {
      context.addIssue({ code: 'custom', path: ['rowHeights'], message: '행 높이는 행 수만큼이어야 한다' })
    }
    if (contentBytes(content) > TABLE_LIMITS.contentBytes) {
      context.addIssue({ code: 'custom', path: [], message: '표 내용이 64KB를 넘는다' })
    }
  })
export type TableContent = z.infer<typeof tableContentSchema>

export const tableStyleSchema = z.looseObject({
  fontFamily: z.string().min(1).refine(within(TABLE_LIMITS.fontFamily)),
  fontSize: z.number().positive().max(TABLE_LIMITS.fontSize),
  color,
  borderColor: color.nullable(),
  borderWidth: z.number().min(0),
  fill: color.nullable().optional(),
  headerFill: color.optional(),
  headerColor: color.optional(),
  align: align.optional(),
  verticalAlign: z.enum(['top', 'middle', 'bottom']).optional(),
  lineHeight: z.number().positive().optional(),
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
export type TableStyle = z.infer<typeof tableStyleSchema>

export const defaultTableStyle: TableStyle = {
  fontFamily: 'Pretendard',
  fontSize: 20,
  color: '#141820',
  borderColor: '#D5DAE1',
  borderWidth: 1,
  fill: null,
  headerFill: '#285BDD',
  headerColor: '#FFFFFF',
  align: 'left',
  verticalAlign: 'middle',
  lineHeight: 1.3,
}

// 새 표는 3행 3열의 빈 표이고 첫 행을 머리글로 쓴다
export const defaultTableContent: TableContent = {
  cells: Array.from({ length: 3 }, () => Array.from({ length: 3 }, () => ({ text: '' }))),
  headerRow: true,
}

export function textProblem(text: string): string | null {
  return [...text].length > TABLE_LIMITS.cellText ? `셀에는 ${TABLE_LIMITS.cellText}자까지 쓸 수 있어요` : null
}
