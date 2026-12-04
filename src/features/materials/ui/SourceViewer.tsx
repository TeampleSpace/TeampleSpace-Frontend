import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '../../../shared/ui/Button.tsx'
import { Modal } from '../../../shared/ui/Modal.tsx'
import { RequestError } from '../../../shared/ui/RequestError.tsx'
import { StatusPanel } from '../../../shared/ui/StatusPanel.tsx'
import { materialsApi } from '../../../entities/material/api.ts'
import { isAccessLoss, isGone } from '../../../entities/material/errors.ts'
import { fileFormat } from '../../../entities/material/fileFormats.ts'
import { kindLabels } from '../../../entities/material/model.ts'
import type { Material, MaterialSource } from '../../../entities/material/model.ts'
import { PdfCanvas } from './PdfCanvas.tsx'
import { LinkedText } from './LinkedText.tsx'
import type { PdfDocument } from './PdfCanvas.tsx'
import { SourceLink } from './ExternalLink.tsx'
import styles from './Materials.module.css'
import linkStyles from './Links.module.css'
import { sharedPreview } from './sharedDocs.ts'

const Markdown = lazy(() => import('./Markdown.tsx'))
const returnNote = '닫으면 이전 화면의 작업을 그대로 이어갑니다.'

// 자료의 원문 팝업. PDF는 실제 파일을 그리고 전체 보기를 한 단계 위에 연다
export function SourceViewer({ material, revisionId, onClose, onError }: {
  material: Pick<Material, 'id' | 'title'> & Partial<Pick<Material, 'currentRevision' | 'createdBy'>>
  revisionId?: string
  onClose: () => void
  onError: (reason: unknown) => void
}) {
  const [source, setSource] = useState<MaterialSource | null>(null)
  const [error, setError] = useState<unknown>()
  // 원문이 삭제됐으면 보던 내용을 가린다
  const [gone, setGone] = useState(false)
  const [request, setRequest] = useState(0)
  const [loadedRequest, setLoadedRequest] = useState(0)
  const [pdf, setPdf] = useState<{ url: string; document: PdfDocument } | null>(null)
  const [fileError, setFileError] = useState<unknown>()
  const [downloading, setDownloading] = useState(false)
  const [fallbackUrl, setFallbackUrl] = useState<string>()
  const downloadRequest = useRef<AbortController | null>(null)
  useEffect(() => () => downloadRequest.current?.abort(), [material.id, revisionId])
  const [page, setPage] = useState(revisionId ? 1 : (material.currentRevision?.excerpt?.page ?? 1))
  const [full, setFull] = useState(false)
  // 보던 개정을 계속 본다. 그사이 새 개정이 생겨도 바꾸지 않는다
  const openedRevisionId = useRef<string | undefined>(undefined)
  // 주소를 다시 받은 뒤에도 실패하면 더 반복하지 않는다
  const reissued = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    void materialsApi.source(material.id, revisionId ?? openedRevisionId.current, controller.signal).then((data) => {
      if (controller.signal.aborted) return
      openedRevisionId.current = data.revisionId
      setSource(data); setLoadedRequest(request); setError(undefined); setFileError(undefined)
    }).catch((reason) => {
      if (controller.signal.aborted) return
      if (isGone(reason) || isAccessLoss(reason)) { setSource(null); setPdf(null); setGone(true) }
      // 주소를 다시 받지 못했으면 파일 영역에 알리고 다시 시도하게 한다
      else setFileError(reason)
      setError(reason); onError(reason)
    })
    return () => controller.abort()
  }, [material.id, revisionId, request, onError])

  // 파일을 읽지 못하면 원문 주소를 한 번 다시 받는다. 보던 쪽은 그대로 둔다
  const onFileError = useCallback((reason: unknown) => {
    if (reissued.current) { setFileError(reason); return }
    reissued.current = true
    setRequest((value) => value + 1)
  }, [])
  const file = source?.file
  const pdfFile = file?.mimeType === 'application/pdf'
  const fileUrl = file?.url
  async function downloadOriginal() {
    if (downloadRequest.current) return
    const controller = new AbortController()
    downloadRequest.current = controller
    setDownloading(true)
    setFallbackUrl(undefined)
    let url: URL | undefined
    try {
      const current = await materialsApi.source(material.id, openedRevisionId.current, controller.signal)
      if (!current.file) return
      const sourceUrl = new URL(current.file.url, window.location.href)
      if (!['http:', 'https:'].includes(sourceUrl.protocol)) throw new Error('원본 주소를 열 수 없어요')
      url = sourceUrl
      const response = await fetch(url.href, { credentials: 'same-origin', signal: controller.signal })
      if (!response.ok) throw new Error('파일을 내려받지 못했어요')
      const blob = await response.blob()
      controller.signal.throwIfAborted()
      const objectUrl = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = objectUrl
      link.download = current.file.fileName
      document.body.append(link)
      try { link.click() } finally {
        link.remove()
        window.setTimeout(URL.revokeObjectURL.bind(URL), 1000, objectUrl)
      }
    } catch (reason) {
      if (controller.signal.aborted) return
      if (isGone(reason) || isAccessLoss(reason)) { setSource(null); setGone(true); setError(reason) }
      if (url) setFallbackUrl(url.href)
      else { setFileError(reason); onError(reason) }
    } finally {
      downloadRequest.current = null
      if (!controller.signal.aborted) setDownloading(false)
    }
  }
  useEffect(() => {
    if (!pdfFile || !fileUrl) return
    let canceled = false
    let destroy = () => {}
    void import('../pdf.ts').then(({ openPdf }) => {
      if (canceled) return undefined
      const task = openPdf(fileUrl)
      destroy = task.destroy
      return task.promise
    }).then((document) => {
      if (canceled || !document) return
      setPdf({ url: fileUrl, document: document as unknown as PdfDocument }); setFileError(undefined)
    }).catch((reason) => { if (!canceled) onFileError(reason) })
    return () => { canceled = true; destroy() }
  }, [pdfFile, fileUrl, source, onFileError])

  const onRendered = useCallback(() => { reissued.current = false }, [])

  // 이전과 다음은 실제 문서의 쪽수로 정한다
  const pageCount = pdf?.document.numPages ?? source?.file?.pageCount ?? 1
  const current = Math.min(Math.max(page, 1), pageCount)
  const retryFile = () => { reissued.current = false; setFileError(undefined); setRequest((value) => value + 1) }
  const pager = (previous: string, next: string) => <>
    <Button variant="secondary" disabled={current <= 1} onClick={() => setPage(current - 1)}>{previous}</Button>
    <Button variant="secondary" disabled={current >= pageCount} onClick={() => setPage(current + 1)}>{next}</Button>
  </>
  const pdfPage = fileError
    ? <RequestError error={fileError} action={<Button onClick={retryFile}>원문 다시 불러오기</Button>} />
    : pdf && pdf.url === fileUrl
      ? <PdfCanvas document={pdf.document} page={current} title={material.title} onError={onFileError} onRendered={onRendered} onNavigate={setPage} />
      : <StatusPanel kind="loading" title="원문을 불러오고 있어요" />
  // 근거로 고정한 개정은 연결 당시 본문을 보여야 해서 지금 문서 미리보기를 쓰지 않는다
  const preview = source?.link && !revisionId ? sharedPreview(source.link.url) : null
  const footer = (close: () => void) => <><p className={styles.returnNote}>{returnNote}</p><Button onClick={close}>이전 화면으로 돌아가기</Button></>

  return <>
    <Modal open size="viewer" minHeight={720} title="자료 보기" description="자료의 원문을 확인하세요." onClose={onClose} footer={footer(onClose)}>
      <div className={styles.document}>
        {gone ? <>
          <h3>원문을 볼 수 없어요</h3>
          <p role="alert">{isAccessLoss(error) ? '이 프로젝트에 더 이상 접근할 수 없어요.' : '자료가 삭제됐어요. 보던 내용은 더 이상 표시하지 않아요.'}</p>
        </> : !source ? (error
          ? <RequestError error={error} action={<Button onClick={() => setRequest((value) => value + 1)}>다시 불러오기</Button>} />
          : <StatusPanel kind="loading" title="원문을 불러오고 있어요" />) : <>
          <h3>{source.title}</h3>
          {source.file && pdfFile && <>
            <p className={styles.documentMeta}>PDF · {current}쪽 / {pageCount}쪽</p>
            <div className={styles.pager}>
              <Button variant="secondary" onClick={() => setFull(true)}>전체 PDF 보기</Button>
              {pager('이전 쪽', '다음 쪽')}
            </div>
            {!full && pdfPage}
          </>}
          {file && !pdfFile && <>
            <p className={styles.documentMeta}>{fileFormat(file.mimeType)} · {file.fileName}</p>
            <Button variant="secondary" loading={downloading} onClick={() => void downloadOriginal()}>원본 파일 다운로드</Button>
            {fallbackUrl && <p role="status">파일을 바로 내려받지 못했어요. <a href={fallbackUrl} target="_blank" rel="noopener noreferrer">새 탭에서 원본 열기</a></p>}
            {fileError ? <RequestError error={fileError} action={<Button onClick={retryFile}>원문 다시 불러오기</Button>} />
              : file.mimeType.startsWith('image/')
                ? <img className={styles.sourceImage} key={loadedRequest} src={file.url} alt={source.title}
                    onLoad={onRendered} onError={() => onFileError(new Error('이미지를 불러오지 못했어요'))} />
                : file.text ? <p className={`${styles.documentBody} ${styles.plain}`}>{file.text}</p>
                : <p className={styles.documentMeta}>추출한 본문이 없어요. 원본 파일에서 내용을 확인하세요.</p>}
            {file.mimeType.startsWith('image/') && <p className={styles.documentMeta}>이미지 속 글자는 자동으로 추출되지 않아요.</p>}
          </>}
          {source.markdown !== null && <>
            <p className={styles.documentMeta}>{kindLabels.memo}{material.createdBy ? ` · ${material.createdBy.name} 님 작성` : ''} · 개정 {source.sourceVersion}</p>
            <div className={styles.documentBody}><Suspense fallback={<p className={styles.plain}>{source.markdown}</p>}><Markdown>{source.markdown}</Markdown></Suspense></div>
          </>}
          {source.link && <>
            <p className={styles.documentMeta}>{kindLabels.link} · <SourceLink url={source.link.url} /></p>
            <p className={linkStyles.address}>{source.link.url}</p>
            {preview && <>
              <p className={styles.documentMeta}>{preview.label} 미리보기예요. 링크가 있는 모든 사용자에게 공유되지 않은 문서는 구글 로그인이나 권한 요청 화면이 보일 수 있어요. 이때는 위의 원본 페이지 열기로 확인해 주세요.</p>
              <iframe className={linkStyles.preview} src={preview.src} title={`${source.title} ${preview.label} 미리보기`}
                sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" />
            </>}
            {!preview && <p className={`${styles.documentBody} ${styles.plain} ${linkStyles.text}`}>{source.link.text ? <LinkedText text={source.link.text} /> : '추출한 본문이 없어요'}</p>}
          </>}
        </>}
      </div>
    </Modal>
    {source && pdfFile && <Modal open={full} size="viewer" title="PDF 전체 보기" description={`${source.title} · 전체 ${pageCount}쪽`}
      onClose={() => setFull(false)} footer={footer(() => setFull(false))}>
      <div className={styles.pager}>{pager('이전 페이지', '다음 페이지')}</div>
      <div className={`${styles.document} ${styles.fullView}`}>
        <h3>{source.title}</h3>
        <p className={styles.documentMeta}>{current} / {pageCount}쪽</p>
        {full && pdfPage}
      </div>
    </Modal>}
  </>
}
