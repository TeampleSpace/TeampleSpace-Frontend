import { useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ExternalLink } from './ExternalLink.tsx'
import { isProjectImage } from '../upload.ts'
import styles from './Materials.module.css'

type Node = { type: string; value?: string; tagName?: string; properties?: object; children?: Node[] }

// 표 칸 안 줄바꿈은 GFM에 없어 br 태그로 저장된다. 원시 HTML 가운데 이 태그만 줄바꿈으로 그린다
function breaks(node: Node) {
  node.children?.forEach((child, index, list) => {
    if (child.type === 'raw' && /^<br\s*\/?>$/i.test(child.value ?? '')) list[index] = { type: 'element', tagName: 'br', properties: {}, children: [] }
    else breaks(child)
  })
}

// 프로젝트 이미지만 그린다. 바깥 주소는 요청하지 않고 열리지 않으면 대체 글을 보인다
function MemoImage({ src, alt = '' }: { src?: unknown; alt?: string }) {
  const [broken, setBroken] = useState(false)
  if (broken || !isProjectImage(src)) return <span className={styles.imageFallback}>{`이미지를 불러오지 못했어요 ${alt}`.trim()}</span>
  return <img src={src} alt={alt} loading="lazy" onError={() => setBroken(true)} />
}

// 원시 HTML은 그리지 않는다. 링크는 새 탭에서 열고 그 사실을 알린다. 문서 안 이동 링크는 그대로 둔다
// 표는 넓으면 표 영역만 가로로 넘긴다
// 그릴 때마다 새로 만들면 부모가 다시 그릴 때 표가 새로 붙어 가로 스크롤과 고른 글이 풀려서 밖에 둔다
const remarkPlugins = [remarkGfm]
const rehypePlugins = [() => breaks]
const components: Components = {
  a: ({ href, title, children }) => href?.startsWith('#') ? <a href={href} title={title}>{children}</a>
    : <ExternalLink href={href ?? ''} title={title}>{children}</ExternalLink>,
  img: ({ src, alt }) => <MemoImage src={src} alt={alt} />,
  table: ({ children }) => <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="표"><table>{children}</table></div>,
}

// 인용에서는 이미지를 불러오지 않고 이미지가 있다는 것만 알린다
const quoteComponents: Components = { ...components, img: ({ alt }) => <span className={styles.imageFallback}>{alt ? `이미지 ${alt}` : '이미지'}</span> }

// quote면 조사 대화의 인용으로 그린다
export default function Markdown({ children, quote }: { children: string; quote?: boolean }) {
  return <div className={styles.markdown}>
    <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={quote ? quoteComponents : components}>
      {children}
    </ReactMarkdown>
  </div>
}
