// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import example from '../../../contracts/examples/element-table.json'
import type { TableContent, TableStyle } from './table.ts'
import { TableView } from './TableView.tsx'

afterEach(cleanup)

const content = example.content as TableContent
const style = example.style as TableStyle

test('셀마다 사각형 위치에 놓고 셀 사각형에서 자른다', () => {
  render(<TableView content={content} style={style} width={720} height={240} />)
  const cells = screen.getAllByRole('cell')
  expect(cells).toHaveLength(9)
  expect(cells[4].style).toMatchObject({ left: '320px', top: '80px', width: '240px', height: '80px', overflow: 'hidden', padding: '8px 12px' })
  expect(cells[4].textContent).toBe('김민지')
  // 글 영역 너비로 줄바꿈하고 글상자와 같은 줄바꿈 규칙을 쓴다
  const text = cells[4].firstElementChild as HTMLElement
  expect(text.style).toMatchObject({ width: '216px', whiteSpace: 'pre-wrap', wordBreak: 'keep-all', overflowWrap: 'anywhere' })
})

test('머리글 행과 셀 서식을 글꼴, 굵기, 색, 정렬, 채움으로 옮긴다', () => {
  render(<TableView content={content} style={style} width={720} height={240} />)
  const cells = screen.getAllByRole('cell')
  const head = cells[0].firstElementChild as HTMLElement
  expect(cells[0].style.background).toBe('rgb(40, 91, 221)')
  expect(head.style).toMatchObject({ color: 'rgb(255, 255, 255)', fontWeight: '700', fontSize: '20px', lineHeight: '1.3' })
  expect(head.style.fontFamily).toBe("'Pretendard', var(--font-slide)")
  const right = cells[5].firstElementChild as HTMLElement
  expect(right.style.textAlign).toBe('right')
  expect(cells[5].style.background).toBe('')
  expect((cells[8].firstElementChild as HTMLElement).style.color).toBe('rgb(232, 97, 31)')
})

test('세로 정렬은 남는 자리를 자동 여백으로 나눠 글이 넘치면 위에서부터 놓는다', () => {
  const view = (verticalAlign: TableStyle['verticalAlign']) => {
    cleanup()
    render(<TableView content={content} style={{ ...style, verticalAlign }} width={720} height={240} />)
    return (screen.getAllByRole('cell')[0].firstElementChild as HTMLElement).style
  }
  expect(view('top')).toMatchObject({ marginTop: '', marginBottom: '' })
  expect(view('middle')).toMatchObject({ marginTop: 'auto', marginBottom: 'auto' })
  expect(view('bottom')).toMatchObject({ marginTop: 'auto', marginBottom: '' })
})

test('테두리 선은 굵기 전체가 상자 안에 오게 그리고 없으면 그리지 않는다', () => {
  const { container, rerender } = render(<TableView content={content} style={{ ...style, borderWidth: 4 }} width={720} height={240} />)
  const lines = [...container.querySelectorAll('line')]
  expect(lines).toHaveLength(8)
  expect(lines[0].getAttribute('y1')).toBe('2')
  expect(lines[0].getAttribute('stroke-width')).toBe('4')
  expect(lines[0].getAttribute('stroke')).toBe('#D5DAE1')
  rerender(<TableView content={content} style={{ ...style, borderColor: null }} width={720} height={240} />)
  expect(container.querySelector('svg')).toBeNull()
})
