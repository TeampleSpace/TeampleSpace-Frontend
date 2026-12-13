import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { materialsApi } from '../../../entities/material/api.ts'
import type { Element, ElementPatch, ImageElement, Presentation, ShapeElement, Slide } from '../../../entities/presentation/schema.ts'
import { ApiError } from '../../../shared/api/client.ts'
import type { SlideViewer } from '../../../shared/lib/shellContext.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import { Modal } from '../../../shared/ui/Modal.tsx'
import layout from '../../../shared/ui/PageLayout.module.css'
import { RequestError } from '../../../shared/ui/RequestError.tsx'
import { StatusPanel } from '../../../shared/ui/StatusPanel.tsx'
import { UnsavedGuard } from '../../../shared/ui/UnsavedGuard.tsx'
import { anchorShift, clampZoom, fitScale, stepZoom, zoomRange, zoomShortcut } from '../coords.ts'
import { kindName, slideName, summarize } from '../describe.ts'
import { useFontChoices } from '../fontChoices.ts'
import { useProjectFonts } from '../projectFonts.ts'
import { cropResult, fullArea } from '../crop.ts'
import type { Rect } from '../crop.ts'
import { groupOf, isPinned, placeGroup, withGroups } from '../selection.ts'
import { align, distribute, restack } from '../arrange.ts'
import type { Order, Side } from '../arrange.ts'
import type { EditorSession, InsertElement, SaveStatus, SessionState } from '../session.ts'
import { BackgroundPanel } from './BackgroundPanel.tsx'
import { ChartPanel } from './ChartPanel.tsx'
import { TableFormat } from './TableFormat.tsx'
import { clampCell, type Cell } from '../tableCells.ts'
import { defaultTableStyle, TABLE_LIMITS } from '../../../entities/presentation/table.ts'
import { defaultChartContent, defaultChartStyle, type ChartKind } from '../../../entities/presentation/chart.ts'
import { ImagePicker } from './ImagePicker.tsx'
import type { PickedImage } from './ImagePicker.tsx'
import { ElementMenu } from './ElementMenu.tsx'
import type { MenuAction } from './ElementMenu.tsx'
import { FormatBar } from './FormatBar.tsx'
import { PositionField } from './PositionField.tsx'
import { ElementLook } from './ElementLook.tsx'
import type { RangeTarget } from './TextEditor.tsx'
import { normalAngle } from '../resize.ts'
import { SlideStage } from './SlideStage.tsx'
import { SlideRevision } from './SlideRevision.tsx'
import { ScriptPanel } from './ScriptPanel.tsx'
import { SlideList } from './SlideList.tsx'
import { ExportButton } from './ExportDialog.tsx'
import { PresentControls } from './PresentControls.tsx'
import type { Capabilities } from '../../../shared/api/contract.ts'
import { useScript } from '../script.ts'
import type { ScriptControl } from '../script.ts'
import styles from './SlideEditor.module.css'

// 여러 요소의 상태 중 가장 먼저 알려야 하는 것
const statusOrder: SaveStatus[] = ['conflict', 'failed', 'saving', 'dirty', 'saved', 'clean']

const saveLabels: Record<SaveStatus, string> = {
  clean: '자동 저장됨',
  saved: '자동 저장됨',
  dirty: '저장 대기',
  saving: '저장 중',
  failed: '저장 실패',
  conflict: '확인이 필요한 수정이 있어요',
}

const chartKinds = [['bar', '막대 차트'], ['line', '꺾은선 차트'], ['pie', '원 차트']] as const
const typeLabels = { text: '텍스트', shape: '도형', image: '이미지', chart: '차트', table: '표', unknown: '표시하지 못하는 요소' }
// 표시하지 못하는 요소는 내용을 다룰 수 없어 위치와 크기, 삭제만 받는다
type ShapeKind = ShapeElement['content']['shape']
const shapeKinds: [ShapeKind, string][] = [
  ['rect', '사각형'], ['ellipse', '타원'], ['line', '선'], ['triangle', '삼각형'], ['star', '별'], ['polygon', '다각형'], ['bubble', '말풍선'],
]
// 꼭짓점이 고르게 보이도록 정사각형 상자로 넣는 도형
const square: ShapeKind[] = ['triangle', 'star', 'polygon']
const notCopyable = '표시하지 못하는 요소는 복사하거나 복제할 수 없어요'
const hasUnknown = (elements: Element[]) => elements.some((element) => element.type === 'unknown')

const mod = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? 'Cmd' : 'Ctrl'

const shortcuts: [string, string][] = [
  [`${mod} + Z`, '실행 취소'],
  [`${mod} + Shift + Z, ${mod} + Y`, '다시 실행'],
  [`${mod} + C`, '선택한 요소 복사'],
  [`${mod} + X`, '선택한 요소 잘라내기'],
  [`${mod} + V`, '복사한 요소 붙여넣기'],
  [`${mod} + D`, '선택한 요소 복제'],
  [`${mod} + A`, '슬라이드의 요소 모두 선택'],
  ['Shift + 클릭, Shift + Enter', '선택에 요소를 더하거나 빼기'],
  ['Delete, Backspace', '선택한 요소 삭제'],
  ['Shift + F10, 메뉴 키', '선택한 요소의 메뉴 열기'],
  ['방향키', '선택한 요소 1px 이동, Shift를 함께 누르면 10px 이동'],
  [`${mod} + 위쪽, 아래쪽 방향키`, '선택한 요소를 한 단계 앞으로, 뒤로'],
  [`${mod} + Shift + 위쪽, 아래쪽 방향키`, '선택한 요소를 맨 앞으로, 맨 뒤로'],
  ['Enter', '선택한 글상자 수정'],
  ['Esc', '글 수정 끝내기, 선택 해제'],
  ['Tab', '다음 요소 선택, 고른 요소에서는 크기와 회전 손잡이로 이동'],
  ['손잡이에서 방향키', '크기 1px 조절이나 1도 회전, Shift를 함께 누르면 10px이나 15도'],
  ['Shift + 손잡이 끌기', '비율을 지켜 크기 조절, 15도 단위로 회전. 이미지는 기본으로 비율을 지켜요'],
  ['Page Up, Page Down', '이전 슬라이드, 다음 슬라이드'],
  ['Home, End', '첫 슬라이드, 마지막 슬라이드'],
  [`${mod} + S`, '남은 입력 바로 저장'],
  [`${mod} + =, ${mod} + -`, '확대, 축소'],
  [`${mod} + 0`, '슬라이드를 화면에 맞추기'],
  [`${mod} + 휠`, '가리킨 곳을 기준으로 확대, 축소'],
  ['?', '단축키 안내 열기'],
]

// 붙여넣기에 쓰는 복사한 요소. 현재 탭에만 둔다
let clipboard: Element[] = []
const remember = (elements: Element[]) => {
  clipboard = elements
}

const unsavedText = '저장하지 못한 입력이 있어요'
// 여러 요소를 옮기지 못했을 때의 안내. 선택이 바뀌거나 다시 연결되면 지운다
const blockedText = { conflict: '충돌한 요소가 있어 옮기지 못했어요', offline: '연결이 끊겨 옮기지 못했어요', pinned: '잠근 요소라 바꾸지 못했어요. 우클릭 메뉴나 요소 정보에서 풀 수 있어요' }

// 입력창, 선택 상자, 모달 안에서는 단축키를 쓰지 않고 기본 입력을 따른다
function typing(target: EventTarget | null) {
  return target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, [contenteditable="true"], dialog'))
}

const sides: [Side, string][] = [
  ['left', '왼쪽 맞춤'], ['center', '가로 가운데 맞춤'], ['right', '오른쪽 맞춤'],
  ['top', '위쪽 맞춤'], ['middle', '세로 가운데 맞춤'], ['bottom', '아래쪽 맞춤'],
]
const orders: [Order, string, string, string][] = [
  ['front', '맨 앞으로', `${mod} + Shift + 위쪽`, '맨 앞으로 보냈어요'],
  ['forward', '앞으로', `${mod} + 위쪽`, '한 단계 앞으로 보냈어요'],
  ['backward', '뒤로', `${mod} + 아래쪽`, '한 단계 뒤로 보냈어요'],
  ['back', '맨 뒤로', `${mod} + Shift + 아래쪽`, '맨 뒤로 보냈어요'],
]

// 버튼으로 연 메뉴는 버튼 바로 아래에 둔다
const menuPlace = (button: HTMLElement) => {
  const box = button.getBoundingClientRect()
  return { x: box.left, y: box.bottom + 4 }
}

// 같은 자리에 겹치지 않게 옮기고 맨 위에 놓는다
const placed = (source: InsertElement, slide: Slide, canvas?: Presentation['canvas']) => placeGroup([source], slide, canvas)[0]

// 여러 요소를 고른 동안 쓰는 이름. 화면 낭독기에도 개수를 알린다
const countLabel = (count: number) => `요소 ${count}개`

// 이미지의 가로세로 비율. 읽지 못하면 4:3으로 둔다
async function imageRatio(url: string) {
  const image = new Image()
  image.src = url
  try {
    await image.decode()
  } catch {
    // 받지 못한 이미지도 기본 비율로 놓고 같은 자리에 안내를 그린다
  }
  return image.naturalWidth > 0 && image.naturalHeight > 0 ? image.naturalWidth / image.naturalHeight : 4 / 3
}

const rejectionMessages: Record<number, string> = {
  401: '로그인이 만료됐어요. 다시 로그인해 주세요',
  403: '이 프로젝트에 더 이상 접근할 수 없어요',
  404: '프로젝트를 찾을 수 없어요',
}

// 가장 큰 글자의 첫 줄을 슬라이드 이름으로 쓴다
type ResizerProps = { label: string; storageKey: string; cssVar: string; min: number; max: number; initial: number; side: 'left' | 'right'; className?: string }

// 칸 경계를 끌거나 방향키로 폭을 바꾸고 이 브라우저에만 기억한다. 폭은 편집 격자의 CSS 변수로 넘긴다
function Resizer({ label, storageKey, cssVar, min, max, initial, side, className }: ResizerProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey))
      return saved >= min && saved <= max ? saved : initial
    } catch {
      return initial
    }
  })
  useEffect(() => {
    const grid = ref.current?.closest<HTMLElement>('[data-resizable]')
    grid?.style.setProperty(cssVar, `${width}px`)
  }, [cssVar, width])
  const resize = (next: number) => {
    const clamped = Math.round(Math.min(max, Math.max(min, next)))
    setWidth(clamped)
    try { localStorage.setItem(storageKey, String(clamped)) } catch { /* 저장이 막혀도 이번 화면에서는 유지한다 */ }
  }
  // 오른쪽 칸은 왼쪽으로 끌거나 왼쪽 방향키를 누를 때 넓어진다
  const grow = side === 'right' ? 1 : -1
  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const handle = event.currentTarget
    handle.focus()
    const box = handle.parentElement!.getBoundingClientRect()
    handle.setPointerCapture(event.pointerId)
    const move = (moved: PointerEvent) => resize(side === 'right' ? moved.clientX - box.left : box.right - moved.clientX)
    const end = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
  }
  return (
    <div
      ref={ref}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      className={`${styles.resizer} ${className ?? ''}`}
      data-side={side}
      onPointerDown={startResize}
      onKeyDown={(event) => {
        const step = event.key === 'ArrowLeft' ? -16 : event.key === 'ArrowRight' ? 16 : 0
        if (!step) return
        event.preventDefault()
        resize(width + step * grow)
      }}
    />
  )
}

type Props = {
  projectId: string
  projectName: string
  session: EditorSession
  // 주소에 있는 슬라이드. 없거나 모르는 값이면 첫 슬라이드를 연다
  slideId?: string
  slideViewers?: SlideViewer[]
  onViewSlide?: (id?: string) => void
  // 개발 서버에서만 넘긴다. 편집을 확인할 예제 문서를 만든다
  onCreateSample?: () => Promise<void>
  // 문서가 없을 때 보여 줄 PPT 생성 버튼
  generate?: ReactNode
  // 서버가 AI 수정을 지원할 때만 요청 버튼을 보여 준다
  aiRevision?: boolean
  // 서버가 발표 대본을 지원할 때만 대본 영역을 보여 준다
  presentationScript?: boolean
  // 서버가 만들 수 있는 내보내기 형식
  exportFormats?: Capabilities['formats']
}

export function SlideEditor({ projectId, projectName, session, slideId, slideViewers = [], onViewSlide, onCreateSample, generate, aiRevision = false, presentationScript = false, exportFormats = [] }: Props) {
  const state = useSyncExternalStore(session.subscribe, session.getState)
  const navigate = useNavigate()
  const base = `/projects/${projectId}/slides`
  const view = state.view
  const found = view?.slides.findIndex((candidate) => candidate.id === slideId) ?? -1
  // 보던 슬라이드가 목록에서 빠지면 같은 자리의 옆 슬라이드를 연다
  const [seen, setSeen] = useState<{ id?: string; index: number }>({ index: 0 })
  if (found >= 0 && (seen.id !== slideId || seen.index !== found)) setSeen({ id: slideId, index: found })
  const gone = found < 0 && slideId !== undefined && seen.id === slideId
  const index = found >= 0 ? found : gone ? Math.min(seen.index, Math.max(0, (view?.slides.length ?? 1) - 1)) : 0
  const removing = useRef<string>(undefined)
  const [removed, setRemoved] = useState(false)
  const goneTo = gone ? view?.slides[index]?.id : undefined
  useEffect(() => {
    if (!goneTo) return
    // 내가 지운 슬라이드가 아니면 다른 팀원이 지웠다고 알린다
    if (removing.current !== seen.id) setRemoved(true)
    removing.current = undefined
    navigate(`${base}/${goneTo}`, { replace: true })
  }, [goneTo, seen.id, base, navigate])
  const currentId = state.loaded && !state.rejected ? view?.slides[index]?.id : undefined
  useEffect(() => {
    onViewSlide?.(currentId)
    return () => onViewSlide?.(undefined)
  }, [currentId, onViewSlide])
  useProjectFonts(projectId, view?.slides.flatMap((slide) =>
    slide.elements.flatMap((element) => element.type === 'text' ? [element.style.fontFamily] : [])) ?? [])
  const script = useScript(view?.id, view?.version, presentationScript)

  if (state.rejected) {
    return (
      <>
        <StatusPanel
          kind="error"
          title={rejectionMessages[state.rejected.status] ?? '편집을 이어갈 수 없어요'}
        />
        <Link to="/">프로젝트 목록으로</Link>
      </>
    )
  }
  if (!state.loaded) {
    return state.connection === 'offline' ? (
      <StatusPanel
        kind="error"
        title="슬라이드를 불러오지 못했어요"
        description="연결 상태를 확인하고 다시 시도해 주세요"
        action={<Button onClick={session.reconnect}>다시 연결</Button>}
      />
    ) : (
      <StatusPanel kind="loading" title="슬라이드를 불러오고 있어요" />
    )
  }
  if (!view) return <NoPresentation projectId={projectId} onCreateSample={onCreateSample} generate={generate} />

  const slide = view.slides[index]
  const online = state.connection === 'online'
  const statuses = Object.values(state.elements).map((element) => element.status)
  const overall = statusOrder.find((status) => statuses.includes(status)) ?? 'clean'
  const failed = Object.keys(state.elements).filter((id) => state.elements[id].status === 'failed')
  // 다른 슬라이드에 남은 충돌은 그 슬라이드로 가서 확인한다
  const conflictElsewhere = view.slides.find(
    (candidate) =>
      candidate.id !== slide.id &&
      candidate.elements.some((element) => state.elements[element.id]?.status === 'conflict'),
  )

  return (
    <>
      {/* 편집 화면을 떠날 때 남은 입력을 먼저 보내고, 보내지 못한 입력이 있을 때만 막는다 */}
      <UnsavedGuard
        dirty={state.pending}
        when={({ nextLocation }) => !nextLocation.pathname.startsWith(base) && session.flush()}
      />
      <header className={`${layout.header} ${styles.header}`}>
        <div className={styles.title}>
          <h1>{projectName}</h1>
          <p role="status">
            {online ? saveLabels[overall] : '연결 끊김'}
            {online && failed.length > 0 && (
              <Button variant="text" onClick={() => failed.forEach((id) => session.retry(id))}>
                다시 시도
              </Button>
            )}
          </p>
        </div>
        <Link to={`/projects/${projectId}?team=1`}>팀원 {state.memberCount}명</Link>
        <PresentControls canvas={view.canvas} slides={view.slides} currentId={slide.id} script={presentationScript ? script.script : undefined} />
        <ExportButton session={session} formats={exportFormats} projectName={projectName} />
      </header>

      {!online && (
        <div role="alert" className={styles.banner}>
          <p>연결이 끊겼어요. 미전송 입력은 현재 탭에만 남아 있어요. 다시 연결되면 이어서 저장해요.</p>
          <Button variant="secondary" onClick={session.reconnect}>
            다시 연결
          </Button>
        </div>
      )}
      {removed && (
        <div role="alert" className={styles.banner}>
          <p>보던 슬라이드를 다른 팀원이 지워 옆 슬라이드로 옮겼어요.</p>
          <Button variant="secondary" onClick={() => setRemoved(false)}>닫기</Button>
        </div>
      )}
      {conflictElsewhere && (
        <div role="alert" className={styles.banner}>
          <p>다른 슬라이드에 확인이 필요한 수정이 있어요.</p>
          <Link to={`${base}/${conflictElsewhere.id}`}>확인하러 가기</Link>
        </div>
      )}

      <div className={styles.editor} data-resizable>
        <nav aria-label="슬라이드 목록" className={styles.slides}>
          <Resizer label="슬라이드 목록 폭" storageKey="teamplespace.slideListWidth" cssVar="--list-width" min={120} max={360} initial={144} side="right" />
          <h2>슬라이드 {view.slides.length}장</h2>
          <SlideList session={session} canvas={view.canvas} slides={view.slides} index={index} base={base} viewers={slideViewers}
            online={online} onRemove={(id) => { removing.current = id }} />
        </nav>
        <Workspace
          key={slide.id}
          projectId={projectId}
          session={session}
          state={state}
          canvas={view.canvas}
          slide={slide}
          heading={`${String(index + 1).padStart(2, '0')} / ${slideName(slide, index)}`}
          label={`${String(index + 1).padStart(2, '0')}번 - ${slideName(slide, index)}`}
          aiRevision={aiRevision}
          script={presentationScript ? script : undefined}
          slideCount={view.slides.length}
          onGo={(target) => {
            const last = view.slides.length - 1
            const next = { prev: index - 1, next: index + 1, first: 0, last }[target]
            if (next >= 0 && next <= last && next !== index) navigate(`${base}/${view.slides[next].id}`)
          }}
        />
      </div>
    </>
  )
}

// 슬라이드 하나의 캔버스와 요소 정보. 슬라이드를 바꾸면 선택을 새로 시작한다
function Workspace({
  projectId,
  session,
  state,
  canvas,
  slide,
  heading,
  label,
  aiRevision,
  script,
  slideCount,
  onGo,
}: {
  projectId: string
  session: EditorSession
  state: SessionState
  canvas: Presentation['canvas']
  slide: Slide
  heading: string
  label: string
  aiRevision: boolean
  script?: ScriptControl
  slideCount: number
  onGo: (target: 'prev' | 'next' | 'first' | 'last') => void
}) {

  const [selection, setSelection] = useState<string[]>([])
  const [editingId, setEditingId] = useState<string>()
  const [shapeKind, setShapeKind] = useState<ShapeKind>('rect')
  const [chartKind, setChartKind] = useState<ChartKind>('bar')
  const [tableSize, setTableSize] = useState({ rows: 3, columns: 3 })
  // 고른 표에서 서식과 편집이 향하는 셀
  const [cell, setCell] = useState<Cell>({ row: 0, col: 0 })
  const [zoom, setZoom] = useState(0)
  // 닫아 둔 충돌 안내. 요소 정보에서 다시 열 수 있다
  const [dismissed, setDismissed] = useState<string>()
  const [area, setArea] = useState<HTMLDivElement | null>(null)
  // 맞춤 배율에 쓰는 편집 영역 크기. 높이는 화면 아래까지 남은 공간이다
  const [areaSize, setAreaSize] = useState({ width: 0, height: 0 })
  const selectedRef = useRef<string[]>([])
  // 편집 중인 글상자에서 고른 글에 서식을 주는 통로
  const rangeTarget = useRef<RangeTarget | null>(null)
  // 배율을 바꿀 때 기준이 된 화면 위치와 그 자리의 문서 좌표. 다시 그린 뒤 같은 점이 그 자리에 오게 스크롤한다
  const anchor = useRef<{ x: number; y: number; docX: number; docY: number }>(undefined)
  // 휠은 잇달아 오므로 멈춘 뒤 마지막 배율만 알린다. 그동안은 처음 기준점을 지킨다
  const wheelTimer = useRef<number>(undefined)
  const wheelAnchor = useRef<{ x: number; y: number; docX: number; docY: number }>(undefined)
  useEffect(() => () => window.clearTimeout(wheelTimer.current), [])
  const [help, setHelp] = useState(false)
  // 단축키 결과 안내. 화면 읽기 도구에도 읽힌다
  const [message, setMessage] = useState('')
  // 남았던 입력이 모두 저장되면 앞서 띄운 저장 실패 안내를 지운다
  useEffect(() => session.subscribe(() => {
    const current = session.getState()
    const settled = current.connection === 'online' && Object.values(current.elements).every((element) => element.status === 'clean' || element.status === 'saved')
    if (settled) setMessage((shown) => (shown === unsavedText ? '' : shown))
    if (current.connection === 'online') setMessage((shown) => (shown === blockedText.offline ? '' : shown))
  }), [session])
  // 이미지 추가 창. 바꿀 이미지가 있으면 바꾸기로 연다
  const [picking, setPicking] = useState<{ replace?: ImageElement; background?: boolean }>()
  // 이미지를 자르는 중인 요소와 지금 고른 보일 영역. 요소 방향의 좌표다
  const [crop, setCrop] = useState<{ id: string; version: number; frame: Rect }>()
  // 이미지는 처음 크기를 바꿀 때의 비율을 지켜 입력 중 반올림이 쌓이지 않게 한다
  const ratios = useRef(new Map<string, number>())
  // 요소 메뉴를 연 자리와 닫을 때 포커스를 돌려줄 곳
  // list가 없으면 요소 메뉴, 있으면 정렬이나 순서 메뉴다
  const [menu, setMenu] = useState<{ x: number; y: number; back: HTMLElement | null; list?: 'align' | 'order' }>()

  useEffect(() => {
    if (!area) return
    const measure = () => {
      const style = getComputedStyle(area)
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
      // 아래 안내 줄과 여백만큼 남기고 슬라이드 전체가 한 화면에 들어오게 한다
      const height = window.innerHeight - area.getBoundingClientRect().top - padding - 72
      setAreaSize({ width: area.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), height: Math.max(height, 240) })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(area)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [area])

  // 다른 슬라이드로 가거나 화면을 떠날 때 남은 입력을 바로 저장한다
  useEffect(
    () => () => {
      for (const id of selectedRef.current) session.endEdit(id)
    },
    [session],
  )

  const online = state.connection === 'online'
  const statusOf = (id: string) => state.elements[id]?.status ?? 'clean'
  // 연결이 끊겼거나 충돌한 요소. 잠금도 바꿀 수 없다
  const halted = (id: string) => !online || statusOf(id) === 'conflict'
  const pinned = (id: string) => isPinned(slide.elements.find((element) => element.id === id))
  const locked = (id: string) => halted(id) || pinned(id)
  const blocked = (ids: string[]) =>
    !online ? blockedText.offline : ids.some((id) => statusOf(id) === 'conflict') ? blockedText.conflict : blockedText.pinned
  const fit = fitScale(canvas, { width: areaSize.width || 1, height: areaSize.height || Infinity })
  const scale = zoom > 0 ? zoom : fit

  // next가 0이면 화면 맞춤이다. at이 없으면 보이는 영역의 가운데를 기준으로 한다
  // at은 휠에서만 온다. 버튼이나 단축키로 바꾸면 기다리던 휠 알림과 휠 기준점을 버린다
  function zoomTo(next: number, at?: { clientX: number; clientY: number }) {
    if (!at) {
      window.clearTimeout(wheelTimer.current)
      wheelAnchor.current = undefined
    }
    const frame = area?.firstElementChild?.getBoundingClientRect()
    if (area && frame) {
      const box = area.getBoundingClientRect()
      const x = at?.clientX ?? box.left + box.width / 2
      const y = at?.clientY ?? box.top + box.height / 2
      // 이어지는 휠은 처음 가리킨 문서 좌표를 그대로 기준으로 삼아 스크롤 반올림이 쌓이지 않게 한다
      const held = wheelAnchor.current
      anchor.current = at && held && held.x === x && held.y === y ? held
        : { x, y, docX: (x - frame.left) / scale, docY: (y - frame.top) / scale }
    }
    const value = next > 0 ? clampZoom(next) : 0
    setZoom(value)
    return value > 0 ? `배율 ${Math.round(value * 100)}%` : '화면에 맞췄어요'
  }

  useLayoutEffect(() => {
    const point = anchor.current
    const frame = area?.firstElementChild?.getBoundingClientRect()
    anchor.current = undefined
    if (!area || !point || !frame) return
    area.scrollBy?.(anchorShift(frame.left, point.x, point.docX, scale), anchorShift(frame.top, point.y, point.docY, scale))
  }, [area, scale])

  // Ctrl이나 Cmd를 누른 휠과 트랙패드 오므리기로 가리킨 곳을 기준으로 확대한다
  const onZoomWheel = useEffectEvent((event: WheelEvent) => {
    const step = event.deltaMode === 1 ? 16 : 1
    const text = zoomTo(scale * Math.exp(-event.deltaY * step * 0.002), event)
    wheelAnchor.current = anchor.current
    window.clearTimeout(wheelTimer.current)
    wheelTimer.current = window.setTimeout(() => {
      wheelAnchor.current = undefined
      setMessage(text)
    }, 300)
  })
  useEffect(() => {
    if (!area) return
    const listener = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      // 브라우저 페이지 확대 대신 슬라이드만 확대한다
      event.preventDefault()
      onZoomWheel(event)
    }
    area.addEventListener('wheel', listener, { passive: false })
    return () => area.removeEventListener('wheel', listener)
  }, [area])
  const modified = slide.elements.some((element) =>
    ['dirty', 'saving', 'failed', 'conflict'].includes(statusOf(element.id)),
  )
  // 고른 요소. 다른 팀원이 지운 요소는 빼고 본다
  const chosen = slide.elements.filter((element) => selection.includes(element.id) && !element.deletedAt)
  const selected = chosen.length === 1 ? chosen[0] : undefined
  // 고른 요소가 바뀌거나 잠기거나 다른 사람이 고치면 자르기를 멈춘다
  const activeCrop = crop && selected?.type === 'image' && selected.id === crop.id && selected.version === crop.version && !locked(selected.id) ? crop : undefined
  const fonts = useFontChoices(projectId, selected?.type === 'text')
  const conflict = slide.elements.find((element) => statusOf(element.id) === 'conflict')
  const latest = conflict ? state.elements[conflict.id]?.serverLatest : undefined

  // 묶음에 든 요소는 묶음째 고른다. 글을 고칠 때만 그 글상자 하나를 고른다
  function select(picked: string[], exact = false) {
    const ids = exact ? picked : withGroups(picked, slide.elements)
    // 선택에서 빠진 요소의 편집 묶음을 닫는다
    const previous = selectedRef.current
    for (const id of previous) if (!ids.includes(id)) session.endEdit(id)
    if (editingId && !(ids.length === 1 && ids[0] === editingId)) setEditingId(undefined)
    selectedRef.current = ids
    setSelection(ids)
    if (ids.length !== previous.length || ids.some((id) => !previous.includes(id)))
      setMessage((shown) => (shown === blockedText.conflict || shown === blockedText.offline ? '' : shown))
    if (ids.length > 1 && ids.length !== previous.length) setMessage(`${countLabel(ids.length)}를 선택했어요`)
  }

  function startEditing(id: string) {
    select([id], true)
    setEditingId(id)
  }

  function resolve(keep: 'server' | 'mine') {
    if (!conflict) return
    session.resolveConflict(conflict.id, keep)
    if (keep === 'server') return
    // 내 입력을 다시 열어 두고 이어서 고치게 한다. 다른 요소로 옮기거나 편집을 끝내면 저장한다
    if (conflict.type !== 'text') return select([conflict.id])
    startEditing(conflict.id)
    // 이미 열려 있던 입력창이면 모달이 닫힌 뒤 포커스를 다시 준다
    requestAnimationFrame(() => area?.querySelector('textarea')?.focus())
  }

  // 새로 생긴 요소를 고르고 키보드로 이어서 다룰 수 있게 포커스를 준다
  // 자르기를 시작한다. 틀은 지금 보이는 영역에서 출발한다
  function startCrop(element: ImageElement) {
    session.endEdit(element.id)
    setCrop({ id: element.id, version: element.version, frame: { x: 0, y: 0, width: element.geometry.width, height: element.geometry.height } })
  }

  // 고른 틀로 상자와 자르기 값을 한 번에 바꾼다. 자르기 값은 원본 전체를 고르면 빠진다
  function finishCrop(element: ImageElement, frame: Rect) {
    const result = cropResult(element.geometry, element.content.crop, frame, { x: element.style.flipX, y: element.style.flipY })
    const { crop: _before, ...rest } = element.content
    session.edit(element.id, { geometry: result.geometry, content: result.crop ? { ...rest, crop: result.crop } : rest })
    session.endEdit(element.id)
    setCrop(undefined)
    focusElement(element.id)
  }

  function cancelCrop(element: ImageElement) {
    setCrop(undefined)
    focusElement(element.id)
  }

  function focusElement(id: string) {
    focusElements([id])
  }

  function focusElements(ids: string[]) {
    select(ids)
    if (ids.length > 0) requestAnimationFrame(() => area?.querySelector<HTMLElement>(`[data-element="${ids[0]}"]`)?.focus())
  }

  // 고른 요소를 지운다. 여러 요소도 되돌리기 한 번으로 돌아온다
  function removeChosen(done = `삭제했어요. ${mod} + Z로 되돌릴 수 있어요`) {
    const ids = chosen.map((element) => element.id)
    if (ids.length === 0) return
    if (ids.some(pinned)) return setMessage(blockedText.pinned)
    run(session.deleteElements(ids).then(() => {
      select([])
      // 지운 요소와 함께 빠진 포커스를 슬라이드의 첫 요소로 옮겨 키보드로 이어서 고르게 한다
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) area?.querySelector<HTMLElement>('[data-element]')?.focus()
      })
    }), ids.length > 1 ? `${countLabel(ids.length)}를 ${done}` : done)
  }

  function duplicate(sources: Element[], done: string) {
    if (hasUnknown(sources)) return setMessage(notCopyable)
    run(session.createElements(slide.id, (current) => placeGroup(sources, current))
      .then((created) => focusElements(created.map((element) => element.id))), done)
  }

  function copyChosen(cut: boolean) {
    if (hasUnknown(chosen)) return setMessage(notCopyable)
    remember(chosen)
    if (cut) return removeChosen('잘라냈어요')
    setMessage(chosen.length > 1 ? `${countLabel(chosen.length)}를 복사했어요` : '복사했어요')
  }

  function openMenu(at: { x: number; y: number }, back: HTMLElement | null, list?: 'align' | 'order') {
    setMenu({ x: at.x, y: at.y, back, list })
  }

  // 메뉴를 닫고 연 곳으로 돌아간다. 그 요소가 지워졌으면 고른 요소로 간다
  function closeMenu(back: boolean) {
    const target = menu?.back
    setMenu(undefined)
    if (!back) return
    if (target?.isConnected) target.focus()
    else area?.querySelector<HTMLElement>(`[data-element="${selectedRef.current[0]}"]`)?.focus()
  }

  // 요소나 빈 곳을 우클릭하면 그 요소를 골라 메뉴를 연다. 글을 고치는 입력창에서는 브라우저 메뉴를 둔다
  function onStageMenu(event: ReactMouseEvent) {
    if (typing(event.target)) return
    event.preventDefault()
    const target = event.target instanceof HTMLElement ? event.target : undefined
    const id = target?.closest<HTMLElement>('[data-element]')?.dataset.element
    if (id && !selectedRef.current.includes(id)) select([id])
    // 무대 바깥 여백처럼 요소도 손잡이도 아닌 곳이면 선택을 푼다
    if (!id && !target?.closest('[data-transform]')) select([])
    openMenu({ x: event.clientX, y: event.clientY }, document.activeElement instanceof HTMLElement ? document.activeElement : null)
  }

  // 도형과 이미지만 뒤집는다. 글상자는 글을 뒤집지 않는다
  const flips = (key: 'flipX' | 'flipY') => chosen.flatMap((element) =>
    element.type === 'shape' || element.type === 'image' ? [{ id: element.id, patch: { style: { ...element.style, [key]: !element.style[key] } } }] : [])
  // 고른 요소가 모두 잠겨 있으면 풀고 아니면 모두 잠근다
  const allPinned = chosen.length > 0 && chosen.every(({ id }) => pinned(id))
  const pins = chosen.flatMap((element) =>
    element.type === 'unknown' ? [] : [{ id: element.id, patch: { style: { ...element.style, locked: !allPinned } } }])

  // 둘 이상을 새 묶음 하나로 묶는다. 이미 묶인 요소도 새 묶음으로 옮긴다
  const group = crypto.randomUUID()
  const groups = chosen.length < 2 || hasUnknown(chosen) ? [] : chosen.flatMap((element) =>
    element.type === 'unknown' ? [] : [{ id: element.id, patch: { style: { ...element.style, groupId: group } } }])
  const ungroups = chosen.flatMap((element) =>
    element.type === 'unknown' || !groupOf(element) ? [] : [{ id: element.id, patch: { style: { ...element.style, groupId: undefined } } }])

  const menuActions: MenuAction[] = [
    { label: '잘라내기', keys: `${mod} + X`, disabled: !online || chosen.length === 0, run: () => copyChosen(true) },
    { label: '복사', keys: `${mod} + C`, disabled: chosen.length === 0, run: () => copyChosen(false) },
    { label: '붙여넣기', keys: `${mod} + V`, disabled: !online || clipboard.length === 0, run: () => duplicate(clipboard, '붙여넣었어요') },
    { label: '복제', keys: `${mod} + D`, disabled: !online || chosen.length === 0, run: () => duplicate(chosen, '복제했어요') },
    { label: '삭제', keys: 'Delete', disabled: !online || chosen.length === 0, run: () => removeChosen() },
    { label: '정렬과 간격', sub: true, disabled: !online || chosen.length === 0, run: () => menu && openMenu(menu, menu.back, 'align') },
    { label: '앞뒤 순서', sub: true, disabled: !online || chosen.length === 0, run: () => menu && openMenu(menu, menu.back, 'order') },
    { ...arrangeAction('묶기', groups, '묶었어요'), keys: `${mod} + G` },
    { ...arrangeAction('묶음 풀기', ungroups, '묶음을 풀었어요'), keys: `Shift + ${mod} + G` },
    arrangeAction('좌우 뒤집기', flips('flipX'), '좌우로 뒤집었어요'),
    arrangeAction('상하 뒤집기', flips('flipY'), '상하로 뒤집었어요'),
    { label: allPinned ? '잠금 풀기' : '잠그기', disabled: !online || pins.length === 0,
      run: () => rearrange(pins, allPinned ? '잠금을 풀었어요' : '잠갔어요. 우클릭 메뉴나 요소 정보에서 풀 수 있어요', halted) },
  ]

  // 하나면 슬라이드에, 여럿이면 고른 범위에 맞춘다. 간격은 셋 이상일 때 같게 한다
  const alignActions: MenuAction[] = [
    ...sides.map(([side, label]) => arrangeAction(label, align(chosen, side, canvas), '맞췄어요')),
    arrangeAction('가로 간격 같게', distribute(chosen, 'x'), '가로 간격을 같게 했어요'),
    arrangeAction('세로 간격 같게', distribute(chosen, 'y'), '세로 간격을 같게 했어요'),
  ]
  const orderActions: MenuAction[] = orders.map(([move, label, keys, done]) =>
    ({ ...arrangeAction(label, restack(slide.elements, chosen.map(({ id }) => id), move), done), keys }))

  function arrangeAction(label: string, changes: { id: string; patch: ElementPatch }[], done: string): MenuAction {
    return { label, disabled: !online || changes.length === 0, run: () => rearrange(changes, done) }
  }

  // 여러 요소를 한 번에 바꾸고 되돌리기 한 단계로 남긴다. 순서를 바꾸느라 고르지 않은 요소가 함께 바뀔 때도 같다
  function rearrange(changes: { id: string; patch: ElementPatch }[], done: string, stuck = locked) {
    if (changes.length === 0) return
    if (changes.some(({ id }) => stuck(id))) return setMessage(blocked(changes.map(({ id }) => id)))
    // 앞서 고친 서식은 따로 한 단계로 끝낸다
    for (const { id } of chosen) session.endEdit(id)
    session.editMany(changes)
    for (const { id } of changes) session.endEdit(id)
    setMessage(done)
  }

  function reorder(move: Order) {
    const [, , , done] = orders.find(([key]) => key === move)!
    rearrange(restack(slide.elements, chosen.map(({ id }) => id), move), done)
  }

  function insert(kind: 'text' | ShapeKind | { chart: ChartKind } | { rows: number; columns: number }) {
    const [boxWidth, boxHeight] = typeof kind === 'object' ? 'chart' in kind ? [480, 300] : [kind.columns * 160, kind.rows * 48]
      : kind === 'text' ? [360, 72] : kind === 'line' ? [240, 24] : square.includes(kind) ? [160, 160] : [200, 120]
    const width = Math.min(canvas.width, boxWidth)
    const height = Math.min(canvas.height, boxHeight)
    const geometry = { x: Math.round((canvas.width - width) / 2), y: Math.round((canvas.height - height) / 2), width, height, rotation: 0, z: 0 }
    const element: InsertElement = typeof kind === 'object' && 'rows' in kind
      ? { type: 'table', geometry, sourceRefs: [], style: defaultTableStyle,
        content: { cells: Array.from({ length: kind.rows }, () => Array.from({ length: kind.columns }, () => ({ text: '' }))), headerRow: true } }
      : typeof kind === 'object'
      ? { type: 'chart', geometry, sourceRefs: [], content: { ...defaultChartContent, kind: kind.chart }, style: defaultChartStyle }
      : kind === 'text'
      ? { type: 'text', geometry, sourceRefs: [], content: { text: '텍스트 입력' },
        style: { fontFamily: 'Pretendard', fontSize: 32, fontWeight: 400, color: '#20242B', align: 'left', lineHeight: 1.4 } }
      : kind === 'line'
        ? { type: 'shape', geometry, sourceRefs: [], content: { shape: kind }, style: { fill: null, stroke: '#42618B', strokeWidth: 4 } }
        : { type: 'shape', geometry, sourceRefs: [], content: { shape: kind },
          style: { fill: '#BFD6F6', stroke: '#42618B', strokeWidth: 2, ...(kind === 'rect' && { cornerRadius: 0 }), ...(kind === 'bubble' && { cornerRadius: 16 }) } }
    run(session.createElement(slide.id, (current) => placed(element, current, canvas)).then((created) => focusElement(created.id)))
  }

  // 새 이미지는 슬라이드 너비의 50%, 높이의 60% 안에 비율을 지켜 가운데에 놓는다
  async function placeImage(image: PickedImage) {
    if (picking?.background) {
      const fit = slide.background?.type === 'image' ? slide.background.fit : undefined
      session.setBackground(slide.id, { type: 'image', fileObjectId: image.fileObjectId, url: image.url, ...(fit ? { fit } : {}) })
      session.endBackground(slide.id)
      setPicking(undefined)
      setMessage('배경 이미지를 정했어요')
      return
    }
    const content = { fileObjectId: image.fileObjectId, alt: image.alt }
    const target = picking?.replace
    if (target) {
      // 원래 이미지는 보내던 입력이 끝나야 지울 수 있어 저장을 마친 뒤에 새 이미지를 놓는다
      session.endEdit(target.id)
      await saved(target.id)
      // 계약에 파일 교체가 없어 같은 자리, 크기, 겹침 순서로 새로 놓은 뒤 원래 이미지를 지운다
      const created = await session.createElement(slide.id, { type: 'image', geometry: target.geometry, content, style: target.style, sourceRefs: [] })
      setPicking(undefined)
      focusElement(created.id)
      run(session.deleteElement(target.id), '이미지를 바꿨어요')
      return
    }
    const ratio = await imageRatio(image.url)
    const width = Math.max(1, Math.round(Math.min(canvas.width * 0.5, canvas.height * 0.6 * ratio)))
    const height = Math.max(1, Math.round(width / ratio))
    const geometry = { x: Math.round((canvas.width - width) / 2), y: Math.round((canvas.height - height) / 2), width, height, rotation: 0, z: 0 }
    const created = await session.createElement(slide.id, (current) => placed({ type: 'image', geometry, content, style: {}, sourceRefs: [] }, current, canvas))
    setPicking(undefined)
    focusElement(created.id)
    setMessage('이미지를 추가했어요')
  }

  // 남은 입력을 보내고 서버가 확인한 뒤에 결과를 알린다
  async function saveNow() {
    if (session.flush()) return setMessage(unsavedText)
    setMessage('저장하고 있어요')
    const done = await new Promise<boolean>((resolve) => {
      const check = () => {
        const current = session.getState()
        const statuses = Object.values(current.elements).map((element) => element.status)
        if (current.connection === 'online' && statuses.some((status) => status === 'dirty' || status === 'saving')) return
        stop()
        resolve(current.connection === 'online' && !statuses.some((status) => status === 'failed' || status === 'conflict'))
      }
      const stop = session.subscribe(check)
      check()
    })
    setMessage(done ? '저장했어요' : unsavedText)
  }

  function saved(id: string) {
    return new Promise<void>((resolve, reject) => {
      const check = () => {
        const current = session.getState()
        const status = current.elements[id]?.status ?? 'clean'
        if (current.connection === 'online' && (status === 'dirty' || status === 'saving')) return
        stop()
        if (current.connection !== 'online') reject(new Error('연결이 복구된 뒤 다시 시도해 주세요'))
        else if (status === 'failed' || status === 'conflict') reject(new Error('원래 이미지의 저장이 끝난 뒤 다시 시도해 주세요'))
        else resolve()
      }
      const stop = session.subscribe(check)
      check()
    })
  }

  function sized(element: Element, axis: 'width' | 'height', value: number) {
    const { geometry } = element
    if (element.type !== 'image') return { ...geometry, [axis]: value }
    if (!ratios.current.has(element.id)) ratios.current.set(element.id, geometry.width / geometry.height)
    const ratio = ratios.current.get(element.id)!
    return axis === 'width'
      ? { ...geometry, width: value, height: Math.max(1, Math.round(value / ratio)) }
      : { ...geometry, height: value, width: Math.max(1, Math.round(value * ratio)) }
  }

  function run(work: Promise<unknown>, done?: string) {
    work.then(() => done && setMessage(done)).catch((error: unknown) =>
      setMessage(error instanceof Error && !(error instanceof TypeError) ? error.message : '처리하지 못했어요. 다시 시도해 주세요'))
  }

  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
    const command = event.ctrlKey || event.metaKey
    // 저장은 글을 입력하는 중에도 받는다. 브라우저의 페이지 저장 창이 뜨지 않게 막는다
    if (command && !event.altKey && (event.code || `Key${event.key.toUpperCase()}`) === 'KeyS') {
      event.preventDefault()
      return void saveNow()
    }
    // 확대와 축소는 글을 입력하는 중에도 받는다. 브라우저 페이지 확대 대신 슬라이드만 바꾼다
    const zoomKey = zoomShortcut(event)
    if (zoomKey) {
      event.preventDefault()
      return void setMessage(zoomTo(zoomKey === 'fit' ? 0 : stepZoom(scale, zoomKey === 'in' ? 1 : -1)))
    }
    if (typing(event.target)) return
    // 한글 자판에서도 같은 자리의 글쇠로 동작하도록 글쇠 위치를 먼저 본다
    const key = command ? (event.code || `Key${event.key.toUpperCase()}`) : event.key
    const handle = (action: () => void) => {
      event.preventDefault()
      action()
    }
    if (!command) {
      if (event.altKey) return
      if (key === '?' || (event.shiftKey && (key === '/' || event.code === 'Slash'))) return handle(() => setHelp(true))
      if (key === 'PageUp') return handle(() => onGo('prev'))
      if (key === 'PageDown') return handle(() => onGo('next'))
      if (key === 'Home') return handle(() => onGo('first'))
      if (key === 'End') return handle(() => onGo('last'))
      if ((key === 'Delete' || key === 'Backspace') && chosen.length > 0) return activeCrop ? undefined : handle(() => removeChosen())
      // 무대에 포커스가 있을 때 메뉴 키나 Shift F10으로 요소 메뉴를 연다
      const active = document.activeElement
      if ((key === 'ContextMenu' || (event.shiftKey && key === 'F10')) && active instanceof HTMLElement && area?.contains(active)) {
        // 브라우저가 이어 보내는 우클릭 이벤트는 포커스가 옮겨 간 메뉴가 받는다
        return handle(() => {
          const box = active.getBoundingClientRect()
          openMenu({ x: box.left, y: box.bottom }, active)
        })
      }
      // 요소 밖에 포커스가 있어도 Esc로 선택을 푼다
      if (key === 'Escape' && chosen.length > 0) return select([])
      return
    }
    if (event.altKey) return
    // 페이지의 글을 골라 둔 상태면 브라우저 복사를 그대로 둔다
    const hasTextSelection = Boolean(window.getSelection()?.toString())
    if (key === 'KeyZ' || key === 'KeyY') {
      const redo = key === 'KeyY' || event.shiftKey
      return handle(() =>
        run(
          (redo ? session.redo() : session.undo()).then((applied) => {
            if (!applied) throw new Error(redo ? '다시 실행할 작업이 없어요' : '되돌릴 작업이 없어요')
          }),
          redo ? '다시 실행했어요' : '되돌렸어요',
        ))
    }
    if (key === 'KeyA') {
      // 잠근 요소는 전체 선택에서도 뺀다
      const ids = slide.elements.filter((element) => !element.deletedAt && !isPinned(element)).map((element) => element.id)
      return handle(() => {
        // 브라우저가 고른 페이지 글은 풀고 요소만 고른다
        window.getSelection()?.removeAllRanges()
        // 무대의 요소에 초점이 있으면 그 요소에 두어 Shift Enter가 그 요소를 넣고 뺀다
        const active = document.activeElement
        const kept = active instanceof HTMLElement && !!area?.contains(active) && ids.includes(active.dataset.element ?? '')
        if (kept) select(ids)
        else focusElements(ids)
        if (ids.length === 1) setMessage(`${countLabel(1)}를 선택했어요`)
      })
    }
    if ((key === 'KeyC' || key === 'KeyX') && chosen.length > 0 && !hasTextSelection) {
      return handle(() => copyChosen(key === 'KeyX'))
    }
    if (key === 'KeyV' && clipboard.length > 0) {
      const sources = clipboard
      return handle(() => duplicate(sources, '붙여넣었어요'))
    }
    if (key === 'KeyG' && chosen.length > 0) {
      return handle(() => event.shiftKey ? rearrange(ungroups, '묶음을 풀었어요') : rearrange(groups, '묶었어요'))
    }
    if (key === 'KeyD' && chosen.length > 0) {
      return handle(() => duplicate(chosen, '복제했어요'))
    }
    if ((key === 'ArrowUp' || key === 'ArrowDown') && chosen.length > 0) {
      const move: Order = key === 'ArrowUp' ? (event.shiftKey ? 'front' : 'forward') : (event.shiftKey ? 'back' : 'backward')
      return handle(() => reorder(move))
    }
  })

  useEffect(() => {
    const listener = (event: KeyboardEvent) => onShortcut(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  return (
    <>
      <section aria-label="슬라이드 편집" className={styles.stage}>
        <div className={styles.stageHead}>
          <h2>{heading}</h2>
          <div className={styles.stageActions}>
            {modified && <span>수정됨</span>}
            {aiRevision && (
              <SlideRevision
                session={session}
                slide={slide}
                label={label}
                busy={modified}
                disabled={!online || !slide.elements.some((element) => element.type === 'text' && !element.deletedAt)}
              />
            )}
          </div>
        </div>
        <div className={styles.tools}>
          <div className={styles.insertTools} role="group" aria-label="요소 추가">
            <Button variant="secondary" disabled={!online} onClick={() => insert('text')}>글상자 추가</Button>
            <select aria-label="추가할 도형" value={shapeKind} disabled={!online} onChange={(event) => setShapeKind(event.target.value as ShapeKind)}>
              {shapeKinds.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select>
            <Button variant="secondary" disabled={!online} onClick={() => insert(shapeKind)}>도형 추가</Button>
            <select aria-label="추가할 차트" value={chartKind} disabled={!online} onChange={(event) => setChartKind(event.target.value as ChartKind)}>
              {chartKinds.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select>
            <Button variant="secondary" disabled={!online} onClick={() => insert({ chart: chartKind })}>차트 추가</Button>
            <select aria-label="표 행 수" value={tableSize.rows} disabled={!online} onChange={(event) => setTableSize({ ...tableSize, rows: Number(event.target.value) })}>
              {Array.from({ length: TABLE_LIMITS.rows }, (_, index) => <option key={index} value={index + 1}>{index + 1}행</option>)}
            </select>
            <select aria-label="표 열 수" value={tableSize.columns} disabled={!online} onChange={(event) => setTableSize({ ...tableSize, columns: Number(event.target.value) })}>
              {Array.from({ length: TABLE_LIMITS.columns }, (_, index) => <option key={index} value={index + 1}>{index + 1}열</option>)}
            </select>
            <Button variant="secondary" disabled={!online} onClick={() => { setCell({ row: 0, col: 0 }); insert(tableSize) }}>표 추가</Button>
            <Button variant="secondary" disabled={!online} onClick={() => setPicking({})}>이미지 추가</Button>
          </div>
          <Button variant="secondary" aria-haspopup="menu" aria-expanded={Boolean(menu) && !menu?.list}
            onClick={(event) => openMenu(menuPlace(event.currentTarget), event.currentTarget)}>더 보기</Button>
        </div>
        {/* 선택을 바꿔도 무대가 움직이지 않게 한 줄로 두고 넘치면 가로로 넘겨 본다. 칸을 떠나면 입력한 서식을 한 단계로 끝낸다 */}
        <div className={styles.format} role="group" aria-label="서식" data-keep-editing onBlur={(event) => {
          // 글을 고치다 서식 막대로 왔으면 입력창이나 서식 막대로 돌아가지 않을 때 편집을 끝낸다
          const next = event.relatedTarget
          // 편집을 이어 가면 편집 한 번이 되돌리기 한 단계가 되게 묶음을 닫지 않는다
          if (editingId && next instanceof Element && next.closest('[data-keep-editing], [aria-label="텍스트 편집"]')) return
          if (editingId) {
            setEditingId(undefined)
            select(selectedRef.current)
          }
          if (selected) session.endEdit(selected.id)
        }}>
          {chosen.length > 0 && <>
            <Button variant="secondary" aria-haspopup="menu" aria-expanded={menu?.list === 'align'}
              onClick={(event) => openMenu(menuPlace(event.currentTarget), event.currentTarget, 'align')}>정렬</Button>
            <Button variant="secondary" aria-haspopup="menu" aria-expanded={menu?.list === 'order'}
              onClick={(event) => openMenu(menuPlace(event.currentTarget), event.currentTarget, 'order')}>순서</Button>
          </>}
          {selected ? (
            selected.type === 'table' ? (
              <TableFormat key={selected.id} element={selected} cell={clampCell(cell, selected.content)} disabled={locked(selected.id)}
                onContent={(content) => session.edit(selected.id, { content })} onDone={() => session.endEdit(selected.id)}
                onCell={setCell} onNotice={setMessage} />
            ) :
            <FormatBar key={selected.id} element={selected} fonts={fonts} disabled={locked(selected.id)}
              onEdit={(patch, input) => session.edit(selected.id, patch, input)}
              onRange={(change) => editingId === selected.id && (rangeTarget.current?.(change) ?? false)}
              onDone={() => session.endEdit(selected.id)}
              onReplace={() => selected.type === 'image' && setPicking({ replace: selected })}
              cropping={Boolean(activeCrop)}
              onCrop={() => selected.type === 'image' && startCrop(selected)}
              onApplyCrop={() => selected.type === 'image' && activeCrop && finishCrop(selected, activeCrop.frame)}
              onCancelCrop={() => selected.type === 'image' && cancelCrop(selected)}
              onClearCrop={() => selected.type === 'image' && finishCrop(selected, fullArea(selected.geometry, selected.content.crop))} />
          ) : (
            <p>{chosen.length > 1 ? `${countLabel(chosen.length)}를 골랐어요` : '요소를 고르면 여기에서 서식을 바꿀 수 있어요'}</p>
          )}
        </div>
        <div
          ref={setArea}
          onContextMenu={onStageMenu}
          className={styles.stageArea}
          // 영역은 맞춤 배율의 크기로 두고 키운 슬라이드는 이 안에서 스크롤한다
          style={{ height: areaSize.width ? canvas.height * fit + 24 : undefined }}
        >
          <SlideStage
            canvas={canvas}
            slide={slide}
            scale={scale}
            selectedIds={selection}
            editingId={editingId}
            locked={locked}
            failed={(id) => statusOf(id) === 'failed'}
            onSelect={(ids) => select(ids)}
            onEditingChange={(id) => {
              if (id) return startEditing(id)
              // 글을 다 고치면 그 글상자가 든 묶음을 다시 고른다
              setEditingId(undefined)
              select(selectedRef.current)
            }}
            onChange={(id, patch, input) => session.edit(id, patch, input)}
            onChangeMany={(changes) => session.editMany(changes)}
            onBlocked={() => setMessage(blocked(chosen.map(({ id }) => id)))}
            rangeTarget={rangeTarget}
            onRangeLimit={() => setMessage('글자 서식 구간은 200개까지 둘 수 있어요')}
            cell={cell}
            onCell={setCell}
            onNotice={setMessage}
            onCommit={(id) => session.endEdit(id)}
            cursors={state.cursors
              .filter((cursor) => cursor.slideId === slide.id)
              .map((cursor) => ({ ...cursor, name: state.memberNames[cursor.userId] ?? '팀원' }))}
            onPointer={(point) => (point ? session.movePointer(slide.id, point.x, point.y) : session.movePointer(null))}
            crop={activeCrop}
            onCropFrame={(frame) => setCrop((current) => current && { ...current, frame })}
            onCropApply={() => selected?.type === 'image' && activeCrop && finishCrop(selected, activeCrop.frame)}
            onCropCancel={() => selected?.type === 'image' && cancelCrop(selected)}
          />
        </div>
        <div className={styles.stageFoot}>
          <p>요소를 클릭해 선택하고 더블클릭해 글을 수정해요. 빈 곳이나 배경에서 끌거나 Shift를 누른 채 클릭하면 여러 요소를 골라요. 끌면 다른 요소와 가운데에 맞춰지고 Alt를 누르면 그대로 옮겨요. 손잡이를 끌면 크기와 각도가 바뀌어요</p>
          <p aria-live="polite" className={styles.shortcutMessage}>{message}</p>
          <Button variant="text" onClick={() => setHelp(true)}>
            단축키
          </Button>
          <div role="group" aria-label="배율" className={styles.zoom}>
            <Button variant="text" disabled={scale <= zoomRange.min} onClick={() => setMessage(zoomTo(stepZoom(scale, -1)))}>
              축소
            </Button>
            <span aria-label={`현재 배율 ${Math.round(scale * 100)}%`}>{Math.round(scale * 100)}%</span>
            <Button variant="text" disabled={scale >= zoomRange.max} onClick={() => setMessage(zoomTo(stepZoom(scale, 1)))}>
              확대
            </Button>
            <Button variant="text" aria-pressed={zoom === 0} onClick={() => setMessage(zoomTo(0))}>
              맞춤
            </Button>
          </div>
        </div>
        {script && <ScriptPanel control={script} slide={slide} slideCount={slideCount} online={online} />}
      </section>

      <aside aria-label="요소 정보" className={styles.inspector}>
        <Resizer label="요소 편집 패널 폭" storageKey="teamplespace.inspectorWidth" cssVar="--inspector-width" min={200} max={420} initial={240} side="left" className={styles.inspectorResizer} />
        {!online ? (
          <>
            <h2>슬라이드 요소 편집</h2>
            <p>연결이 복구되면 편집할 수 있어요. 미전송 입력은 현재 탭에만 보관돼요.</p>
          </>
        ) : chosen.length > 1 ? (
          <MultiDetails count={chosen.length}
            conflicted={chosen.some((element) => statusOf(element.id) === 'conflict')}
            failed={chosen.filter((element) => statusOf(element.id) === 'failed').map((element) => element.id)}
            onReview={() => setDismissed(undefined)}
            onRetry={(ids) => ids.forEach((id) => session.retry(id))}
            onDuplicate={() => duplicate(chosen, '복제했어요')}
            onDelete={() => removeChosen()}
            onClear={() => select([])} />
        ) : !selected ? (
          <>
            <h2>슬라이드 요소 편집</h2>
            <p>텍스트나 도형을 선택해 수정하세요. 드래그해 위치를 옮길 수 있어요.</p>
            <BackgroundPanel key={slide.id} background={slide.background} failed={state.backgrounds[slide.id] === 'failed'} disabled={!online}
              onChange={(background) => session.setBackground(slide.id, background)}
              onDone={() => session.endBackground(slide.id)}
              onPickImage={() => setPicking({ background: true })}
              onRetry={() => session.retryBackground(slide.id)} />
          </>
        ) : (
          <>
            <h2>{typeLabels[selected.type]}</h2>
            {statusOf(selected.id) === 'conflict' && (
              <div role="alert" className={styles.notice}>
                <p>다른 팀원이 먼저 수정했어요</p>
                <Button variant="secondary" onClick={() => setDismissed(undefined)}>
                  내용 확인
                </Button>
              </div>
            )}
            {statusOf(selected.id) === 'failed' && (
              <div role="alert" className={styles.notice}>
                <p>저장하지 못했어요. 입력한 내용은 남아 있어요</p>
                <Button variant="secondary" onClick={() => session.retry(selected.id)}>
                  다시 시도
                </Button>
              </div>
            )}
            {selected.type === 'text' && (
              <Button
                variant="secondary"
                disabled={locked(selected.id)}
                onClick={() => startEditing(selected.id)}
              >
                슬라이드에서 글 수정
              </Button>
            )}
            {selected.type === 'unknown' && (
              <>
                <p>아직 표시하지 못하는 요소예요. 옮기거나 지울 수 있어요</p>
                <h3>원래 종류</h3>
                <ul className={styles.chips}><li>{kindName(selected)}</li></ul>
                <Button variant="secondary" disabled={locked(selected.id)} onClick={() => removeChosen()}>삭제</Button>
              </>
            )}
            {selected.type === 'image' && <ImageSource key={selected.id} projectId={projectId} element={selected} />}
            {selected.type === 'chart' && (
              <ChartPanel key={selected.id} content={selected.content} style={selected.style} disabled={locked(selected.id)}
                onContent={(content) => session.edit(selected.id, { content })} onChange={(style) => session.edit(selected.id, { style })}
                onDone={() => session.endEdit(selected.id)} />
            )}
            <h3>위치</h3>
            <div className={styles.position}>
              {(['x', 'y'] as const).map((axis) => (
                <PositionField
                  key={`${selected.id}-${axis}`}
                  label={axis.toUpperCase()}
                  value={selected.geometry[axis]}
                  disabled={locked(selected.id)}
                  onChange={(value) =>
                    session.edit(selected.id, { geometry: { ...selected.geometry, [axis]: value } })
                  }
                />
              ))}
            </div>
            <h3>크기</h3>
            <div className={styles.position}>
              {(['width', 'height'] as const).map((axis) => (
                <PositionField key={`${selected.id}-${axis}`} label={axis === 'width' ? '너비' : '높이'}
                  value={selected.geometry[axis]} min={1} disabled={locked(selected.id)}
                  onChange={(value) => session.edit(selected.id, { geometry: sized(selected, axis, value) })} />
              ))}
            </div>
            <h3>회전</h3>
            <div className={styles.position}>
              <PositionField key={`${selected.id}-rotation`} label="각도" unit="도" value={normalAngle(selected.geometry.rotation)} min={0} max={359}
                disabled={locked(selected.id)}
                onChange={(value) => session.edit(selected.id, { geometry: { ...selected.geometry, rotation: value } })} />
            </div>
            {selected.type !== 'unknown' && (
              <ElementLook element={selected} locked={locked(selected.id)} halted={halted(selected.id)}
                onEdit={(patch) => session.edit(selected.id, patch)} onDone={() => session.endEdit(selected.id)} />
            )}
          </>
        )}
      </aside>

      <Modal
        open={Boolean(conflict) && dismissed !== conflict?.id}
        title="같은 요소가 수정됐어요"
        description="내용을 확인하고 이어서 편집하세요."
        size="confirm"
        onClose={() => setDismissed(conflict?.id)}
        footer={
          <>
            <Button disabled={!latest} onClick={() => resolve('server')}>
              최신 내용으로 계속
            </Button>
            <Button variant="secondary" disabled={!latest} onClick={() => resolve('mine')}>
              내 입력으로 다시 편집
            </Button>
          </>
        }
      >
        <p className={styles.compare}>서버의 최신 내용: {summarize(latest, conflict)}</p>
        <p className={styles.compare}>내가 입력한 내용: {summarize(conflict, latest)}</p>
      </Modal>
      {menu && <ElementMenu at={menu} onClose={closeMenu}
        label={menu.list === 'align' ? (chosen.length > 1 ? '고른 범위에 맞추기' : '슬라이드에 맞추기') : menu.list === 'order' ? '앞뒤 순서' : '요소 메뉴'}
        actions={menu.list === 'align' ? alignActions : menu.list === 'order' ? orderActions : menuActions} />}
      {picking && (
        <ImagePicker projectId={projectId} purpose={picking.background ? 'background' : picking.replace ? 'replace' : 'add'} onClose={() => setPicking(undefined)} onPick={placeImage} />
      )}
      <Modal open={help} title="단축키" description="글을 고치는 중에는 입력창의 기본 단축키가 먼저 적용돼요." onClose={() => setHelp(false)}>
        <dl className={styles.shortcuts}>
          {shortcuts.map(([keys, action]) => (
            <div key={keys}>
              <dt>{keys}</dt>
              <dd>{action}</dd>
            </div>
          ))}
        </dl>
      </Modal>
    </>
  )
}

// 여러 요소를 고른 동안의 요소 정보. 함께 쓸 수 있는 동작만 둔다
function MultiDetails({ count, conflicted, failed, onReview, onRetry, onDuplicate, onDelete, onClear }: {
  count: number; conflicted: boolean; failed: string[]
  onReview: () => void; onRetry: (ids: string[]) => void; onDuplicate: () => void; onDelete: () => void; onClear: () => void
}) {
  return (
    <>
      <h2>{countLabel(count)} 선택</h2>
      {conflicted && (
        <div role="alert" className={styles.notice}>
          <p>다른 팀원이 먼저 수정한 요소가 있어요</p>
          <Button variant="secondary" onClick={onReview}>내용 확인</Button>
        </div>
      )}
      {failed.length > 0 && (
        <div role="alert" className={styles.notice}>
          <p>{countLabel(failed.length)}를 저장하지 못했어요. 입력한 내용은 남아 있어요</p>
          <Button variant="secondary" onClick={() => onRetry(failed)}>다시 시도</Button>
        </div>
      )}
      <p>끌거나 방향키로 함께 옮겨요. Shift를 누른 채 클릭하면 선택에서 빼요.</p>
      <div className={styles.multiActions}>
        <Button variant="secondary" onClick={onDuplicate}>복제</Button>
        <Button variant="secondary" onClick={onDelete}>삭제</Button>
        <Button variant="text" onClick={onClear}>선택 해제</Button>
      </div>
    </>
  )
}

// 이미지의 대체 텍스트와 근거 자료
// 발표를 만들 때 근거 자료에서 넣은 이미지면 그 자료로 가는 길을 보여 준다
function ImageSource({ projectId, element }: { projectId: string; element: ImageElement }) {
  const { materialId } = element.content
  // 지운 자료는 제목 대신 삭제된 자료로 보인다
  const [material, setMaterial] = useState<{ id: string; title?: string }>()
  useEffect(() => {
    if (!materialId) return
    const controller = new AbortController()
    materialsApi.get(materialId, controller.signal).then(
      (found) => setMaterial({ id: materialId, title: found.title }),
      (error) => { if (error instanceof ApiError && ['MATERIAL_DELETED', 'NOT_FOUND'].includes(error.code)) setMaterial({ id: materialId }) })
    return () => controller.abort()
  }, [materialId])
  const shown = material?.id === materialId ? material : undefined

  if (!materialId) return null
  return (
    <>
      <h3>근거 자료</h3>
      {shown && !shown.title
        ? <p className={styles.altHint}>삭제된 자료</p>
        : <Link to={`/projects/${projectId}/materials?material=${materialId}`}>{shown?.title ?? '자료 열기'}</Link>}
      <p className={styles.altHint}>발표를 만들 때 근거 자료에서 넣은 이미지예요</p>
    </>
  )
}

// 아직 발표 자료를 만들기 전
function NoPresentation({
  projectId,
  onCreateSample,
  generate,
}: {
  projectId: string
  onCreateSample?: () => Promise<void>
  generate?: ReactNode
}) {
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<unknown>()

  return (
    <>
      <header className={layout.header}>
        <div className={styles.intro}>
          <h1>아직 만든 PPT가 없어요</h1>
          <p>발표 구성을 정하고 디자인을 고르면, 팀원들과 함께 편집할 PPT가 만들어져요.</p>
        </div>
      </header>
      <section className={styles.steps}>
        <h2>자료 모으기, 발표 구성, 디자인 선택, PPT 생성</h2>
        <div className={styles.row}>
          {generate}
          <Link className={generate ? styles.secondaryLink : styles.primaryLink} to={`/projects/${projectId}/outline`}>
            발표 구성으로 이동
          </Link>
          {onCreateSample && (
            <Button
              variant="secondary"
              loading={creating}
              onClick={() => {
                setCreating(true)
                setError(undefined)
                onCreateSample()
                  .catch(setError)
                  .finally(() => setCreating(false))
              }}
            >
              개발용 예제 문서 만들기
            </Button>
          )}
        </div>
        <RequestError error={error} />
      </section>
    </>
  )
}
