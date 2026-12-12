import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ExternalLink } from './ExternalLink.tsx'
import styles from './Materials.module.css'

type Node = { type: string; value?: string; tagName?: string; properties?: object; children?: Node[] }

// 표 칸 안 줄바꿈은 GFM에 없어 br 태그로 저장된다. 원시 HTML 가운데 이 태그만 줄바꿈으로 그린다
function breaks(node: Node) {
  node.children?.forEach((child, index, list) => {
    if (child.type === 'raw' && /^<br\s*\/?>$/i.test(child.value ?? '')) list[index] = { type: 'element', tagName: 'br', properties: {}, children: [] }
    else breaks(child)
  })
}

// 원시 HTML은 그리지 않는다. 링크는 새 탭에서 열고 그 사실을 알린다. 문서 안 이동 링크는 그대로 둔다
// 표는 넓으면 표 영역만 가로로 넘긴다
export default function Markdown({ children }: { children: string }) {
  return <div className={styles.markdown}>
    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[() => breaks]} components={{
      a: ({ href, title, children }) => href?.startsWith('#') ? <a href={href} title={title}>{children}</a>
        : <ExternalLink href={href ?? ''} title={title}>{children}</ExternalLink>,
      table: ({ children }) => <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="표"><table>{children}</table></div>,
    }}>
      {children}
    </ReactMarkdown>
  </div>
}
