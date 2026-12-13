// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router'
import MaterialsPage from './MaterialsPage.tsx'
import { SourceViewer } from './SourceViewer.tsx'
import { projectsApi } from '../../../entities/project/api.ts'
import type { Project } from '../../../entities/project/model.ts'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import type { User } from '../../../entities/session/model.ts'
import { createMaterialsMock } from '../../../mocks/materials.ts'
import type { MaterialsMock } from '../../../mocks/materials.ts'

// PDF.js는 테스트 환경에서 돌지 않아 문서 열기만 바꾼다. 실제 PDF 표시는 브라우저에서 확인한다
vi.mock('../../../entities/project/api.ts', () => ({ projectsApi: { get: vi.fn() } }))
vi.mock('./MarkdownEditor.tsx', () => import('./MarkdownEditor.double.tsx'))
const pdf = vi.hoisted(() => ({ opened: [] as string[], failOpen: 0, failRender: 0, rendered: [] as number[] }))
vi.mock('../pdf.ts', () => ({
  openPdf: (url: string) => {
    pdf.opened.push(url)
    const document = {
      numPages: 3,
      getPage: async (page: number) => ({
        // PDF.js처럼 this를 쓰는 메서드로 둔다
        getViewport: () => ({ width: 100, height: 140, convertToViewportPoint(x: number, y: number) { return [x, this.height - y] } }),
        getAnnotations: async () => [
          { subtype: 'Link', url: 'https://example.com/pdf-link', rect: [10, 100, 60, 128] },
          { subtype: 'Link', url: 'javascript:alert(1)', rect: [10, 10, 60, 20] },
          { subtype: 'Widget', rect: [10, 10, 60, 20] },
          { subtype: 'Link', dest: 'chapter', rect: [10, 30, 60, 40] },
        ],
        getTextContent: async () => ({ items: [
          { str: 'https://example.com/pdf-link', transform: [10, 0, 0, 10, 10, 110], width: 50 },
          { str: '자세한 안내 www.example.com/guide.', transform: [10, 0, 0, 10, 10, 60], width: 80 },
          { str: 'file:///etc/passwd', transform: [10, 0, 0, 10, 10, 80], width: 40 },
          // 한 줄의 주소가 두 조각으로 나뉘어 와도 하나로 잡는다
          { str: '근거 https://example.', transform: [10, 0, 0, 10, 10, 20], width: 40 },
          { str: 'com/report 참고', transform: [10, 0, 0, 10, 50, 20], width: 30, hasEOL: true },
          { str: '(https://en.wikipedia.org/wiki/Function_(mathematics)).', transform: [10, 0, 0, 10, 10, 5], width: 80 },
        ] }),
        render: () => {
          const failed = pdf.failRender > 0 && (pdf.failRender -= 1) >= 0
          if (!failed) pdf.rendered.push(page)
          return { promise: failed ? Promise.reject(new Error('만료된 주소')) : Promise.resolve(), cancel() {} }
        },
      }),
      getDestination: async (name: string) => name === 'chapter' ? [{ num: 9, gen: 0 }, { name: 'XYZ' }] : null,
      getPageIndex: async () => 2,
    }
    const failed = pdf.failOpen > 0 && (pdf.failOpen -= 1) >= 0
    return { promise: failed ? Promise.reject(new Error('만료된 주소')) : Promise.resolve(document), destroy() {} }
  },
}))

const member = '0193a000-0000-7000-8000-0000000000d2'
let mock: MaterialsMock
let actor = ''

function mount(search = '') {
  const project: Project = { id: mock.projectId, name: '캠퍼스 친환경 전환', topic: null, presentationConstraints: null,
    ownerId: mock.ownerId, version: 1, memberCount: 2, createdAt: '2026-11-18T00:00:00Z', updatedAt: '2026-11-18T00:00:00Z' }
  vi.mocked(projectsApi.get).mockResolvedValue(project)
  const user: User = { id: actor, name: mock.names[actor], email: null, canEmailReauth: false, consentVersions: {},
    ownedProjectCount: 0, onboardingStatus: 'completed', identities: [], version: 1 }
  const session = { user, setUser: vi.fn(), refresh: vi.fn(), capabilities: null, loading: false, error: undefined }
  const router = createMemoryRouter([{ element: <SessionContext value={session}><Outlet context={{ setCurrentProject: vi.fn() }} /></SessionContext>, children: [
    { path: '/projects/:projectId/materials', element: <MaterialsPage /> },
  ] }], { initialEntries: [`/projects/${mock.projectId}/materials${search}`] })
  render(<RouterProvider router={router} />)
}
const viewer = () => within(screen.getByRole('dialog', { name: '자료 보기' }))
const sources = () => mock.calls.filter((call) => call.path.includes('/source'))
async function openViewer() {
  fireEvent.click(await screen.findByRole('button', { name: '원문 보기' }))
  return viewer()
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(pdf, { opened: [], failOpen: 0, failRender: 0, rendered: [] })
  mock = createMaterialsMock()
  actor = mock.ownerId
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => mock.fetchAs(actor)(input, init))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

test.each([
  ['수업.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['도식.png', 'image/png'],
])('파일 원문 %s는 형식에 맞는 미리보기를 연다', async (title, mimeType) => {
  mock.seed('file', title, { mimeType, text: '자료구조 수업 본문' })
  mount()
  const popup = await openViewer()
  if (mimeType === 'image/png') expect(await popup.findByRole('img', { name: title })).toBeTruthy()
  else expect(await popup.findByText('자료구조 수업 본문')).toBeTruthy()
  expect(popup.getByRole('button', { name: '원본 파일 다운로드' })).toBeTruthy()
  expect(pdf.opened).toHaveLength(0)
})

test.each([true, false])('외부 다운로드의 읽기 허용 여부가 %s일 때 작업 화면을 유지한다', async (allowed) => {
  const remote = 'https://storage.example.test/signed-image'
  const inner = mock.fetchAs(actor)
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === remote) {
      if (!allowed) throw new TypeError('Failed to fetch')
      return new Response('원본')
    }
    const response = await inner(input, init)
    if (!String(input).includes('/source')) return response
    const data = await response.json()
    data.file.url = remote
    return new Response(JSON.stringify(data), { headers: response.headers })
  })
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:original-photo')
    static revokeObjectURL = vi.fn()
  })
  let clicked: { href: string; download: string } | undefined
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked = { href: this.href, download: this.download }
  })
  try {
    mock.seed('file', '도식.png', { mimeType: 'image/png' })
    mount()
    const popup = await openViewer()
    fireEvent.click(await popup.findByRole('button', { name: '원본 파일 다운로드' }))
    if (allowed) {
      await waitFor(() => expect(clicked?.href).toBe('blob:original-photo'))
      expect(clicked?.download).toBe('도식.png')
    } else {
      const fallback = await popup.findByRole('link', { name: '새 탭에서 원본 열기' })
      expect(fallback.getAttribute('href')).toBe(remote)
      expect(fallback.getAttribute('target')).toBe('_blank')
    }
    expect(popup.getByRole('img', { name: '도식.png' })).toBeTruthy()
  } finally {
    click.mockRestore()
  }
})

test('PDF 파일은 열려도 그리기에 계속 실패하면 자동 재발급은 한 번으로 제한한다', async () => {
  mock.seed('file', '손상된 보고서.pdf')
  pdf.failRender = 5
  mount()
  const popup = await openViewer()
  expect(await popup.findByRole('button', { name: '원문 다시 불러오기' })).toBeTruthy()
  expect(sources()).toHaveLength(2)
  expect(pdf.opened).toHaveLength(2)
})

test('재발급된 주소가 같아도 PDF를 다시 열고 보던 쪽을 복원한다', async () => {
  mock.seed('file', '동일 주소 보고서.pdf')
  pdf.failOpen = 1
  const inner = mock.fetchAs(actor)
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await inner(input, init)
    if (String(input).includes('/source') && response.ok) {
      const value = await response.json()
      value.file.url = '/same-pdf-url'
      return new Response(JSON.stringify(value), { status: 200, headers: response.headers })
    }
    return response
  })
  mount()
  const popup = await openViewer()
  expect(await popup.findByText('PDF · 1쪽 / 3쪽')).toBeTruthy()
  expect(sources()).toHaveLength(2)
  expect(pdf.opened).toEqual(['/same-pdf-url', '/same-pdf-url'])
})

test('PDF 원문은 실제 쪽수로 이전과 다음을 정하고 전체 보기에서 한 단계씩 돌아온다', async () => {
  mock.seed('file', '교내 일회용품 조사.pdf', { pageCount: 6 })
  mount()
  const popup = await openViewer()
  // 서버가 알려 준 쪽수보다 실제 문서의 쪽수를 따른다
  expect(await popup.findByText('PDF · 1쪽 / 3쪽')).toBeTruthy()
  expect(popup.getByRole('button', { name: '이전 쪽' })).toHaveProperty('disabled', true)
  await waitFor(() => expect(pdf.rendered).toEqual([1]))
  fireEvent.click(popup.getByRole('button', { name: '다음 쪽' }))
  await waitFor(() => expect(pdf.rendered).toEqual([1, 2]))
  fireEvent.click(popup.getByRole('button', { name: '다음 쪽' }))
  expect(popup.getByText('PDF · 3쪽 / 3쪽')).toBeTruthy()
  expect(popup.getByRole('button', { name: '다음 쪽' })).toHaveProperty('disabled', true)
  await waitFor(() => expect(pdf.rendered).toEqual([1, 2, 3]))
  // 전체 보기는 원문 팝업 위에 열리고 보던 쪽을 이어 간다
  fireEvent.click(popup.getByRole('button', { name: '전체 PDF 보기' }))
  const full = within(screen.getByRole('dialog', { name: 'PDF 전체 보기' }))
  expect(full.getByText('3 / 3쪽')).toBeTruthy()
  fireEvent.click(full.getByRole('button', { name: '이전 페이지' }))
  expect(full.getByText('2 / 3쪽')).toBeTruthy()
  // 닫으면 원문 팝업으로, 다시 닫으면 자료 화면으로 돌아간다
  fireEvent.click(full.getByRole('button', { name: '이전 화면으로 돌아가기' }))
  expect(screen.queryByRole('dialog', { name: 'PDF 전체 보기' })).toBeNull()
  expect(viewer().getByText('PDF · 2쪽 / 3쪽')).toBeTruthy()
  fireEvent.click(viewer().getByRole('button', { name: '이전 화면으로 돌아가기' }))
  expect(screen.queryByRole('dialog', { name: '자료 보기' })).toBeNull()
  expect(screen.getByRole('heading', { level: 2, name: '교내 일회용품 조사.pdf' })).toBeTruthy()
  expect(pdf.opened).toHaveLength(1)
})

test('PDF 쪽 안의 웹 링크를 같은 자리에 새 탭 링크로 두고 위험한 주소는 빼낸다', async () => {
  mock.seed('file', '링크가 있는 보고서.pdf')
  mount()
  const popup = await openViewer()
  const link = await popup.findByRole('link', { name: /^1쪽의 링크 https:\/\/example\.com\/pdf-link ?\(새 탭에서 열림\)$/ })
  expect(link.getAttribute('href')).toBe('https://example.com/pdf-link')
  expect(link.getAttribute('target')).toBe('_blank')
  const spot = link.parentElement as HTMLElement
  expect([spot.style.left, spot.style.top, spot.style.width, spot.style.height]).toEqual(['10%', '8.57143%', '50%', '20%'])
  expect(popup.queryByRole('link', { name: /javascript/ })).toBeNull()
})

test('PDF 본문에 글자로만 적힌 주소와 문서 안 링크도 누를 수 있다', async () => {
  mock.seed('file', '목차가 있는 보고서.pdf')
  mount()
  const popup = await openViewer()
  const written = await popup.findByRole('link', { name: /^1쪽의 링크 https:\/\/www\.example\.com\/guide ?\(새 탭에서 열림\)$/ })
  expect(written.getAttribute('href')).toBe('https://www.example.com/guide')
  // 주석이 이미 걸린 주소는 한 번만 두고 웹 주소가 아닌 글자는 링크로 만들지 않는다
  expect(popup.getAllByRole('link', { name: /example\.com\/pdf-link/ })).toHaveLength(1)
  expect(popup.queryByRole('link', { name: /file:/ })).toBeNull()
  const split = popup.getByRole('link', { name: /^1쪽의 링크 https:\/\/example\.com\/report ?\(새 탭에서 열림\)$/ })
  // 앞 조각 안에서 시작해 뒤 조각 안에서 끝난다. 앞 조각은 10에서 50, 뒤 조각은 50에서 80이다
  const spot = (split.parentElement as HTMLElement).style
  const [left, width] = [parseFloat(spot.left), parseFloat(spot.width)]
  expect(left > 10 && left < 50 && left + width > 50 && left + width < 80).toBe(true)
  // 주소 안의 괄호는 남기고 주소를 감싼 괄호와 마침표는 뺀다
  expect(popup.getByRole('link', { name: /^1쪽의 링크 https:\/\/en\.wikipedia/ }).getAttribute('href')).toBe('https://en.wikipedia.org/wiki/Function_(mathematics)')
  fireEvent.click(popup.getByRole('button', { name: '1쪽의 링크 3쪽으로 이동' }))
  await popup.findByText('PDF · 3쪽 / 3쪽')
})

test('원문 주소가 만료되면 다시 발급받고 보던 쪽을 유지한다', async () => {
  mock.seed('file', '보고서.pdf')
  mount()
  const popup = await openViewer()
  await popup.findByText('PDF · 1쪽 / 3쪽')
  // 쪽 수 글자는 문서를 열면 바로 보인다. 첫 쪽 그리기가 끝난 뒤에 넘겨야 두 쪽이 모두 그려진다
  await waitFor(() => expect(pdf.rendered).toEqual([1]))
  fireEvent.click(popup.getByRole('button', { name: '다음 쪽' }))
  await waitFor(() => expect(pdf.rendered).toEqual([1, 2]))
  // 다음 쪽을 읽다가 주소가 만료된다
  pdf.failRender = 1
  fireEvent.click(popup.getByRole('button', { name: '다음 쪽' }))
  await waitFor(() => expect(sources()).toHaveLength(2))
  await waitFor(() => expect(pdf.rendered).toEqual([1, 2, 3]))
  expect(pdf.opened).toHaveLength(2)
  expect(popup.getByText('PDF · 3쪽 / 3쪽')).toBeTruthy()
  // 같은 개정의 원문을 다시 요청한다
  expect(sources()[1].path).toContain('revisionId=')
})

test('다시 받은 주소도 실패하면 반복하지 않고 다시 시도하게 한다', async () => {
  mock.seed('file', '보고서.pdf')
  pdf.failOpen = 2
  mount()
  const popup = await openViewer()
  expect(await popup.findByRole('button', { name: '원문 다시 불러오기' })).toBeTruthy()
  expect(sources()).toHaveLength(2)
  fireEvent.click(popup.getByRole('button', { name: '원문 다시 불러오기' }))
  expect(await popup.findByText('PDF · 1쪽 / 3쪽')).toBeTruthy()
})

test('원문이 삭제되면 보던 내용을 가리고 안내한다', async () => {
  const id = mock.seed('file', '보고서.pdf')
  mount()
  const popup = await openViewer()
  await popup.findByText('PDF · 1쪽 / 3쪽')
  mock.get(id)!.deleted = true
  pdf.failRender = 1
  fireEvent.click(popup.getByRole('button', { name: '다음 쪽' }))
  expect(await popup.findByText('자료가 삭제됐어요. 보던 내용은 더 이상 표시하지 않아요.')).toBeTruthy()
  expect(popup.queryByRole('img')).toBeNull()
  expect(popup.queryByRole('button', { name: '전체 PDF 보기' })).toBeNull()
})

test('접근 권한이 사라지면 원문과 자료 화면을 함께 가린다', async () => {
  mock.seed('file', '보고서.pdf', { createdBy: member })
  actor = member
  mount()
  const popup = await openViewer()
  await popup.findByText('PDF · 1쪽 / 3쪽')
  mock.removeMember(member)
  pdf.failRender = 1
  fireEvent.click(popup.getByRole('button', { name: '다음 쪽' }))
  expect(await screen.findByText('이 프로젝트에 더 이상 접근할 수 없어요')).toBeTruthy()
  expect(screen.queryByRole('dialog', { name: '자료 보기' })).toBeNull()
  expect(screen.queryByText('보고서.pdf')).toBeNull()
})

test('링크 자료는 원문 팝업에서, 노트 자료는 상세에서 바로 본문을 보여 준다', async () => {
  const link = mock.seed('link', '감축 사례', { text: '여러 대학이 반납함을 늘렸다.', description: '반납함 위치 근거로 인용' })
  mock.seed('memo', '인터뷰 노트', { createdBy: member, markdown: '## 확인한 점\n\n- 반납함이 멀다' })
  mount()
  const body = await screen.findByRole('textbox', { name: '노트 내용' }) as HTMLTextAreaElement
  await waitFor(() => expect(body.value).toBe('## 확인한 점\n\n- 반납함이 멀다'))
  expect(screen.queryByRole('button', { name: '원문 보기' })).toBeNull()
  cleanup()
  mount(`?material=${link}`)
  // 링크 글자는 주소 대신 여는 문서와 새 탭 열림을 알려 주고 주소와 추가 이유는 따로 보여 준다
  const origin = await screen.findByRole('link', { name: /^example\.com 원본 페이지 열기 ?\(새 탭에서 열림\)$/ })
  expect(origin.getAttribute('href')).toBe('https://example.com/reuse-cup')
  expect(origin.getAttribute('target')).toBe('_blank')
  expect(screen.getByText('이 링크를 추가한 이유')).toBeTruthy()
  expect(screen.getByText('반납함 위치 근거로 인용')).toBeTruthy()
  const next = await openViewer()
  expect(await next.findByText('여러 대학이 반납함을 늘렸다.')).toBeTruthy()
  expect(next.getByRole('link', { name: /^example\.com 원본 페이지 열기 ?\(새 탭에서 열림\)$/ }).getAttribute('href')).toBe('https://example.com/reuse-cup')
  expect(next.getByText('https://example.com/reuse-cup')).toBeTruthy()
})

test('구글 문서 링크는 원문 팝업 안에 미리보기로 보여 주고 원본은 새 탭으로 연다', async () => {
  const url = 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789/edit?usp=sharing'
  const doc = mock.seed('link', '조사 계획서', { url, text: '수집한 글자' })
  mount(`?material=${doc}`)
  const popup = await openViewer()
  const frame = await popup.findByTitle('조사 계획서 구글 문서 미리보기')
  expect(frame.getAttribute('src')).toBe('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789/preview')
  expect(popup.getByRole('link', { name: /^docs\.google\.com 원본 페이지 열기/ }).getAttribute('href')).toBe(url)
  expect(popup.queryByText('수집한 글자')).toBeNull()
})

test('근거로 고정한 구글 문서 개정은 미리보기 대신 연결 당시 본문을 보여 준다', async () => {
  const id = mock.seed('link', '조사 계획서', { url: 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789/edit', text: '연결 당시 본문' })
  const material = mock.get(id)!
  render(<SourceViewer material={{ id, title: material.title }} revisionId={material.revisions[0]!.id} onClose={vi.fn()} onError={vi.fn()} />)
  expect(await viewer().findByText('연결 당시 본문')).toBeTruthy()
  expect(viewer().queryByTitle(/미리보기$/)).toBeNull()
  expect(viewer().getByRole('link', { name: /^docs\.google\.com 원본 페이지 열기/ })).toBeTruthy()
})

test('고정된 개정이 있으면 최신 노트 대신 연결 당시 원문을 조회한다', async () => {
  const id = mock.seed('memo', '회의 노트', { markdown: '연결 당시 노트' })
  const material = mock.get(id)!
  const previous = material.revisions[0]
  material.revisions.push({ ...previous, id: crypto.randomUUID(), sourceVersion: 2, markdown: '새로운 노트' })

  render(<SourceViewer material={{ id, title: material.title }} revisionId={previous.id} onClose={vi.fn()} onError={vi.fn()} />)

  expect(await viewer().findByText('연결 당시 노트')).toBeTruthy()
  expect(viewer().queryByText('새로운 노트')).toBeNull()
  expect(sources()[0].path).toContain(`revisionId=${previous.id}`)
})

test('처리 중이거나 실패한 자료에는 원문 보기를 두지 않는다', async () => {
  mock.faults.holdAnalysis = true
  mock.seed('file', '보고서.pdf', { status: 'processing' })
  mount()
  await screen.findByText('PDF 본문을 추출하고 있어요.')
  expect(screen.queryByRole('button', { name: '원문 보기' })).toBeNull()
})
