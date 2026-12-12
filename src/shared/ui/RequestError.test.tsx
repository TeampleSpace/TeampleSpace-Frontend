// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { ApiError } from '../api/client.ts'
import { RequestError } from './RequestError.tsx'

afterEach(cleanup)

const limit = (extra: object) => new ApiError(403, { requestId: 'req_test',
  error: { code: 'USAGE_LIMIT_EXCEEDED', message: '요금제 한도를 넘었습니다.', retryable: false, ...extra } })

test('한도 안내가 뜨는 한도 초과는 그리지 않고 한도 값이 없으면 기존 문구를 보여 준다', () => {
  const { container } = render(<RequestError error={limit({ metric: 'materialAi', limit: 30, used: 30, resetsAt: null, planKey: 'free' })} />)
  expect(container.textContent).toBe('')
  render(<RequestError error={limit({})} />)
  expect(screen.getByText('요금제 한도를 넘어 처리하지 않았습니다')).toBeTruthy()
})
