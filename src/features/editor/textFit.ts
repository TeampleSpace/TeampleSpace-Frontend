import type { TextElement } from '../../entities/presentation/schema.ts'
import { textBlocks, textStyle } from '../../entities/presentation/textStyle.ts'
import styles from '../../entities/presentation/SlideRenderer.module.css'

const projectFont = 'ProjectFont-'
let probe: HTMLDivElement | undefined

// 글꼴을 다 불러왔는지 본다. 아직이면 불러오기를 시작하고 재지 않는다
function fontReady(element: TextElement) {
  const fonts = document.fonts
  if (!fonts) return true
  const { fontFamily, fontSize, fontWeight } = element.style
  // 프로젝트 글꼴은 등록 전이면 check가 참을 돌려주므로 등록과 불러오기를 따로 본다
  if (fontFamily.startsWith(projectFont)) {
    return [...fonts].some((face) => face.family.replace(/['"]/g, '') === fontFamily && face.status === 'loaded')
  }
  // 굵게 준 구간은 굵은 글꼴로 잰다
  const bold = fontWeight < 700 && element.content.ranges?.some((range) => range.bold)
  const { text } = element.content
  const missing = [fontWeight, ...(bold ? [700] : [])].map((weight) => `${weight} ${fontSize}px '${fontFamily}'`)
    .filter((font) => !fonts.check(font, text))
  for (const font of missing) void fonts.load(font, text).catch(() => undefined)
  return missing.length === 0
}

// 렌더러와 같은 블록과 토막을 그린다
function paint(target: HTMLElement, element: TextElement) {
  const blocks = textBlocks(element)
  target.replaceChildren(...blocks.map((block) => {
    const line = document.createElement('div')
    if (block.marker) {
      line.className = styles.item
      line.style.paddingLeft = `${block.indent}em`
      const marker = document.createElement('span')
      marker.className = styles.marker
      Object.assign(marker.style, { width: `${block.indent}em`, marginLeft: `-${block.indent}em` })
      marker.textContent = block.marker
      line.append(marker)
    }
    for (const run of block.runs) {
      if (!run.style) {
        line.append(run.text)
        continue
      }
      const span = document.createElement('span')
      Object.assign(span.style, Object.fromEntries(Object.entries(run.style).filter(([, value]) => value !== undefined)))
      span.textContent = run.text
      line.append(span)
    }
    return line
  }))
  // 끝 개행 뒤에도 입력창은 커서가 놓일 줄이 필요하다. 보이지 않는 글자로 그 줄을 함께 잰다
  if (!blocks[0].marker && element.content.text.endsWith('\n')) target.lastElementChild?.append('\u200b')
}

// 화면과 같은 글꼴과 줄바꿈으로 글 높이를 잰다. 잴 수 없으면 undefined
export function fittedHeight(element: TextElement): number | undefined {
  if (typeof document === 'undefined' || !fontReady(element)) return undefined
  if (!probe) {
    probe = document.createElement('div')
    probe.className = styles.text
    probe.setAttribute('aria-hidden', 'true')
    document.body.append(probe)
  }
  const { fontFamily, fontSize, fontWeight, lineHeight, fontStyle, letterSpacing } = textStyle(element)
  // 글꼴 이름은 팀원이 정한 글이라 속성마다 따로 넣는다. 잘못된 값은 그 속성만 무시된다
  Object.assign(probe.style, {
    visibility: 'hidden', pointerEvents: 'none', left: '-100000px', top: '0', width: `${element.geometry.width}px`,
    fontFamily, fontSize: `${fontSize}px`, fontWeight: String(fontWeight), lineHeight: String(lineHeight),
    fontStyle: fontStyle ?? '', letterSpacing: letterSpacing ?? '',
  })
  paint(probe, element)
  return Math.ceil(probe.getBoundingClientRect().height) || undefined
}

// 글이 상자를 넘으면 높이를 늘린다. 회전한 상자는 위쪽 변이 제자리에 있도록 옮긴다
export function grownGeometry(element: TextElement, height: number): TextElement['geometry'] {
  const { x, y, rotation } = element.geometry
  const grow = height - element.geometry.height
  const radians = rotation * Math.PI / 180
  const round = (value: number) => Math.round(value * 100) / 100
  return { ...element.geometry, height, x: round(x - grow / 2 * Math.sin(radians)), y: round(y + grow / 2 * (Math.cos(radians) - 1)) }
}
