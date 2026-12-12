// @vitest-environment jsdom
import { StrictMode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import sampleTransactions from '../../../../contracts/examples/billing-transactions.json'
import { billingApi } from '../../../entities/billing/api.ts'
import { transactionListSchema } from '../../../entities/billing/model.ts'
import type { Transaction } from '../../../entities/billing/model.ts'
import { ApiError } from '../../../shared/api/client.ts'
import { TransactionList } from './TransactionList.tsx'

const page = transactionListSchema.parse(sampleTransactions)
const [paid, failed] = page.items
const refund: Transaction = { ...paid, id: 'r1', kind: 'refund', occurredAt: '2026-12-13T03:00:00Z', receiptUrl: 'javascript:alert(1)' }
const apiError = (status: number, code: string) => new ApiError(status, { error: { code, message: code, retryable: false }, requestId: 'r' })

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const mount = () => render(<StrictMode><TransactionList /></StrictMode>)
const cells = (row: HTMLElement) => within(row).getAllByRole('cell').map((cell) => cell.textContent)

test('서버 기록을 결제일, 내용, 금액, 상태, 영수증으로 그리고 영수증은 https 주소만 새 창으로 연다', async () => {
  vi.spyOn(billingApi, 'transactions').mockResolvedValue({ items: [refund, paid, failed], nextCursor: null })
  mount()
  const rows = (await screen.findAllByRole('row')).slice(1)
  expect(cells(rows[0])).toEqual(['2026년 12월 13일', 'TeampleSpace basic 요금제 1개월테스트', '3,500원', '환불', ''])
  expect(cells(rows[1])).toEqual(['2026년 12월 12일', 'TeampleSpace basic 요금제 1개월테스트', '3,500원', '결제 완료', '보기'])
  expect(cells(rows[2])[3]).toBe('결제 실패')
  expect(within(rows[2]).getAllByRole('cell')[3].dataset.tone).toBe('failed')
  const receipt = within(rows[1]).getByRole('link', { name: '2026년 12월 12일 결제 완료 영수증 보기, 새 창' })
  expect(receipt.getAttribute('href')).toBe(paid.receiptUrl)
  expect(receipt.getAttribute('target')).toBe('_blank')
  expect(receipt.getAttribute('rel')).toBe('noopener noreferrer')
  expect(within(rows[0]).queryByRole('link')).toBeNull()
  expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull()
})

test('내역이 없으면 안내하고 불러오지 못하면 다시 시도한다', async () => {
  const read = vi.spyOn(billingApi, 'transactions').mockResolvedValue({ items: [], nextCursor: null })
  mount()
  expect(await screen.findByText('아직 결제 내역이 없어요')).toBeTruthy()
  expect(screen.getByText('구독을 시작하면 결제일과 금액, 영수증을 여기에서 볼 수 있어요')).toBeTruthy()
  cleanup()

  // 다시 시도를 누르기 전까지는 실패한다
  let broken = true
  read.mockImplementation(async () => { if (broken) throw apiError(500, 'INTERNAL'); return page })
  mount()
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain('결제 내역을 불러오지 못했어요')
  broken = false
  fireEvent.click(within(alert).getByRole('button', { name: '다시 시도' }))
  expect(await screen.findByText('결제 완료')).toBeTruthy()
})

test('더 보기는 다음 커서로 이어 붙이고 새 첫 줄로 포커스를 옮기며 커서가 거절되면 처음부터 다시 읽는다', async () => {
  const older: Transaction = { ...paid, id: 'old', occurredAt: '2026-11-12T03:00:00Z' }
  const read = vi.spyOn(billingApi, 'transactions').mockImplementation(async (cursor) => cursor ? { items: [older], nextCursor: null } : page)
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '더 보기' }))
  expect(await screen.findByText('2026년 11월 12일')).toBeTruthy()
  expect(read).toHaveBeenLastCalledWith(page.nextCursor)
  await waitFor(() => expect(document.activeElement?.id).toBe('transaction-old'))
  expect(screen.getAllByRole('row')).toHaveLength(4)
  expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull()
  cleanup()

  read.mockReset()
  read.mockImplementation(async (cursor) => { if (cursor) throw apiError(422, 'INVALID_CURSOR'); return page })
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '더 보기' }))
  await waitFor(() => expect(read.mock.calls.filter(([cursor]) => cursor === null).length).toBeGreaterThanOrEqual(2))
  expect(await screen.findAllByText('결제 완료')).toHaveLength(1)
  expect(screen.queryByRole('alert')).toBeNull()
})

test('더 보기와 처음 읽기가 실패하거나 다시 시도해도 포커스가 결제 내역 안에 남는다', async () => {
  let broken = true
  vi.spyOn(billingApi, 'transactions').mockImplementation(async (cursor) => {
    if (cursor && broken) throw apiError(500, 'INTERNAL')
    return cursor ? { items: [{ ...paid, id: 'old', occurredAt: '2026-11-12T03:00:00Z' }], nextCursor: null } : page
  })
  mount()
  const more = await screen.findByRole('button', { name: '더 보기' })
  more.focus()
  fireEvent.click(more)
  // 같은 버튼이 다시 시도로 바뀌어 누른 자리에 포커스가 남는다
  expect((await screen.findByRole('alert')).textContent).toBe('결제 내역을 더 불러오지 못했어요')
  expect(more.textContent).toBe('다시 시도')
  expect(document.activeElement).toBe(more)
  broken = false
  fireEvent.click(more)
  await waitFor(() => expect(document.activeElement?.id).toBe('transaction-old'))
  cleanup()

  let failing = true
  vi.spyOn(billingApi, 'transactions').mockImplementation(async () => { if (failing) throw apiError(500, 'INTERNAL'); return page })
  mount()
  const retry = within(await screen.findByRole('alert')).getByRole('button', { name: '다시 시도' })
  failing = false
  fireEvent.click(retry)
  expect(await screen.findByText('결제 완료')).toBeTruthy()
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: '결제 내역' }).closest('section'))
})
