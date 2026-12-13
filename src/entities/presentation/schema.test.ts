import { expect, test } from 'vitest'
import example from '../../../contracts/examples/presentation.json'
import table from '../../../contracts/examples/element-table.json'
import chart from '../../../contracts/examples/element-chart.json'
import star from '../../../contracts/examples/element-shape-star.json'
import line from '../../../contracts/examples/element-shape-line-arrow.json'
import ranged from '../../../contracts/examples/element-text-ranges.json'
import common from '../../../contracts/examples/element-shape-common-style.json'
import { elementSchema, presentationSchema, withText } from './schema.ts'

test('계약의 예제 문서가 문서 형식 검사를 통과한다', () => {
  const doc = presentationSchema.parse(example)
  const elements = doc.slides.flatMap((slide) => slide.elements)

  // 편집 실험과 파일 출력 실험에 필요한 요소가 모두 들어 있는지 확인한다
  expect(new Set(elements.map((element) => element.type))).toEqual(
    new Set(['text', 'shape', 'image']),
  )
  expect(JSON.stringify(example)).toContain('\\n')
  expect(elements.some((element) => element.sourceRefs.length > 0)).toBe(true)
  expect(elements.some((element) => element.geometry.rotation !== 0)).toBe(true)
})

test('순서 목록과 본문이 어긋난 문서는 거절한다', () => {
  const broken = structuredClone(example)
  broken.slideIds.reverse()
  expect(presentationSchema.safeParse(broken).success).toBe(false)
})

test('요소가 다른 슬라이드를 가리키는 문서는 거절한다', () => {
  const broken = structuredClone(example)
  broken.slides[0].elements[0].slideId = broken.slides[1].id
  expect(presentationSchema.safeParse(broken).success).toBe(false)
})

test('모르는 종류나 값의 요소는 문서를 막지 않고 원래 종류를 kind에 둔 자리 표시 요소로 읽는다', () => {
  const heart = { ...star, content: { shape: 'heart' } }
  const longPalette = { ...chart, style: { ...chart.style, palette: Array(13).fill('#000000') } }
  const ragged = { ...table, content: { ...table.content, cells: [...table.content.cells, [{ text: '하나' }]] } }
  for (const [raw, kind] of [[ragged, 'table'], [longPalette, 'chart'], [heart, 'shape']] as const) {
    expect(elementSchema.parse(raw)).toEqual({
      id: raw.id, slideId: raw.slideId, version: raw.version, geometry: raw.geometry, sourceRefs: raw.sourceRefs,
      type: 'unknown', kind, content: raw.content, style: raw.style,
    })
  }
  const future = structuredClone(example)
  future.slides[0].elements[0].type = 'video'
  expect(presentationSchema.parse(future).slides[0].elements[0]).toMatchObject({ type: 'unknown', kind: 'video' })
})

test('별과 화살촉 달린 선 예제는 도형으로 읽고 꼭짓점 수와 선 모양을 그대로 둔다', () => {
  for (const raw of [star, line]) {
    const shape = elementSchema.parse(raw)
    expect(shape.type).toBe('shape')
    expect(shape.content).toEqual(raw.content)
    expect(shape.style).toEqual(raw.style)
  }
})

test('아는 요소에 이 화면이 모르는 키와 글상자 서식 구간이 있어도 버리지 않는다', () => {
  const text = elementSchema.parse(ranged)
  expect(text.type).toBe('text')
  expect(text.content).toEqual(ranged.content)
  expect(text.style).toEqual(ranged.style)
  expect(elementSchema.parse(common).style).toEqual(common.style)
})

test('글을 바꾸면 서식 구간을 새 길이로 자르고 빈 구간과 대리 쌍 가운데 경계를 정리한다', () => {
  const content = { text: 'abcdef', extra: 1, ranges: [{ start: 0, end: 2, bold: true }, { start: 2, end: 5, italic: true }, { start: 5, end: 6, color: '#FF0000' }] }
  expect(withText(content, 'abcd')).toEqual({ text: 'abcd', extra: 1, ranges: [{ start: 0, end: 2, bold: true }, { start: 2, end: 4, italic: true }] })
  // 이모지 가운데를 가리키게 된 경계는 이모지 앞으로 당긴다
  expect(withText({ ...content, ranges: [{ start: 0, end: 4, bold: true }] }, 'abc\u{1F600}d').ranges).toEqual([{ start: 0, end: 3, bold: true }])
  expect(withText({ text: 'a' }, 'b')).toEqual({ text: 'b' })
})

test('글을 고치면 고친 자리 뒤의 서식 구간이 함께 움직이고 서로 겹치지 않는다', () => {
  const content = { text: 'abcdef', ranges: [{ start: 0, end: 3, bold: true }, { start: 3, end: 6, italic: true }] }
  // 앞에 넣으면 뒤로 민다
  expect(withText(content, 'xabcdef').ranges).toEqual([{ start: 1, end: 4, bold: true }, { start: 4, end: 7, italic: true }])
  // 구간 끝에 이어 쓰면 앞 구간이 늘어난다
  expect(withText(content, 'abcXdef').ranges).toEqual([{ start: 0, end: 4, bold: true }, { start: 4, end: 7, italic: true }])
  // 두 구간에 걸친 글을 바꾸면 앞 구간은 줄고 뒤 구간이 새 글을 맡는다
  expect(withText(content, 'abXef').ranges).toEqual([{ start: 0, end: 2, bold: true }, { start: 2, end: 5, italic: true }])
  // 가운데를 지우면 그만큼 당긴다
  expect(withText(content, 'abef').ranges).toEqual([{ start: 0, end: 2, bold: true }, { start: 2, end: 4, italic: true }])
})

test('표와 차트 예제는 표와 차트 요소로 읽는다', () => {
  expect(elementSchema.parse(chart)).toMatchObject({ type: 'chart', content: chart.content, style: chart.style })
  expect(elementSchema.parse(table)).toMatchObject({ type: 'table', content: table.content, style: table.style })
})
