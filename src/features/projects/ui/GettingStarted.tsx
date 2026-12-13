import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { Project } from '../../../entities/project/model.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import { StudioPreview } from '../../design/ui/StudioPreview.tsx'
import { studioPreview } from '../../design/ui/studioPreviews.ts'
import styles from './Projects.module.css'

export function GettingStarted({ onCreate, onJoin }: { onCreate: () => void; onJoin: () => void }) {
  return <>
    <section className={styles.intro}>
      <h2>팀 프로젝트 시작하기</h2>
      <p>프로젝트를 만들거나 초대 링크로 참여하세요.</p>
    </section>
    <div className={styles.startOptions}>
      <section className={styles.startCard}>
        <h2>새 프로젝트</h2><p>이름을 정하고 팀원을 초대하세요.</p>
        <Button onClick={onCreate}>프로젝트 만들기</Button>
      </section>
      <section className={styles.startCard}>
        <h2>초대받은 프로젝트</h2><p>팀원이 보낸 초대 링크를 붙여 넣으세요.</p>
        <Button variant="secondary" onClick={onJoin}>초대 링크로 참여</Button>
      </section>
    </div>
  </>
}

type Step = { title: string; body: string; screen: string; path: (id: string) => string; preview: ReactNode }

// 템플릿의 첫 장이나 지정한 장을 그대로 줄여 그린다
function TemplateSlide({ name, index = 0, className }: { name: string; index?: number; className?: string }) {
  const slide = studioPreview(name)?.[index]?.document
  return slide ? <div className={className}><StudioPreview slide={slide} /></div> : null
}

const steps: Step[] = [
  {
    title: '프로젝트 만들기와 팀원 초대',
    body: '프로젝트 이름과 발표 주제를 정하고 초대 링크를 팀원에게 보내요. 팀원은 링크로 바로 참여해요.',
    screen: '팀원 관리',
    path: (id) => `/projects/${id}?team=1`,
    preview: <>
      <div className={styles.previewRow}><strong>팀 발표</strong><span className={styles.previewTag}>팀원 3명</span></div>
      {['민지', '서준', '하윤'].map((name, index) => <div key={name} className={styles.previewRow}>
        <span className={styles.previewAvatar}>{name.slice(0, 1)}</span>{name}{index === 0 && <span className={styles.previewTag}>소유자</span>}
      </div>)}
      <span className={styles.previewButton}>초대 링크 복사</span>
    </>,
  },
  {
    title: '자료 모으기와 자료 조사',
    body: '파일, 링크, 노트를 한곳에 모으고 AI 자료 조사로 필요한 내용을 더 찾아요. 자료마다 팀원과 노트를 남길 수 있어요.',
    screen: '자료',
    path: (id) => `/projects/${id}/materials`,
    preview: <>
      <div className={styles.previewTabs}>{['전체', '파일', '링크', '노트', '조사'].map((tab, index) =>
        <span key={tab} className={index === 0 ? styles.previewChosen : undefined}>{tab}</span>)}</div>
      {[['PDF', '설문 결과 정리'], ['링크', '관련 기사'], ['노트', '회의에서 나온 아이디어'], ['조사', '국내 사례 조사']].map(([kind, name]) =>
        <div key={name} className={styles.previewRow}><span className={styles.previewTag}>{kind}</span>{name}</div>)}
    </>,
  },
  {
    title: '발표 구성',
    body: '모은 자료로 발표 흐름을 만들고 항목마다 근거 자료를 연결해요. 팀원과 함께 순서와 내용을 다듬어요.',
    screen: '발표 구성',
    path: (id) => `/projects/${id}/outline`,
    preview: <ol className={styles.previewOutline}>
      {[['문제 제기', 1], ['조사 결과', 3], ['해결 방안', 2], ['기대 효과', 1]].map(([name, sources], index) =>
        <li key={name} className={styles.previewRow}><span className={styles.previewNumber}>{index + 1}</span>{name}<span className={styles.previewTag}>근거 {sources}</span></li>)}
    </ol>,
  },
  {
    title: '디자인 선택',
    body: '발표에 어울리는 템플릿을 고르거나 글꼴과 색상을 직접 정해 슬라이드 모양을 맞춰요.',
    screen: '디자인 설정',
    path: (id) => `/projects/${id}/design`,
    preview: <div className={styles.previewTemplates}>
      <TemplateSlide name="burgundy-editorial" />
      <TemplateSlide name="tech-pitch" className={styles.previewChosen} />
      <TemplateSlide name="open-campus" />
    </div>,
  },
  {
    title: '슬라이드 편집',
    body: '만들어진 슬라이드를 팀원과 동시에 고치고 슬라이드마다 발표 대본을 준비해요.',
    screen: '슬라이드',
    path: (id) => `/projects/${id}/slides`,
    preview: <div className={styles.previewSlides}>
      <div className={styles.previewStrip}>
        <TemplateSlide name="field-notes" className={styles.previewChosen} />
        <TemplateSlide name="field-notes" index={1} />
        <TemplateSlide name="field-notes" index={2} />
      </div>
      <TemplateSlide name="field-notes" />
    </div>,
  },
]

// 서비스를 쓰는 순서. 프로젝트가 있으면 가장 최근 프로젝트의 해당 화면으로 이어 준다
export function ServiceGuide({ project }: { project?: Project }) {
  const content = <>
    <p className={styles.muted}>{project
      ? `단계마다 가장 최근 프로젝트 ${project.name}의 화면으로 바로 갈 수 있어요.`
      : '자료를 모으는 것부터 슬라이드를 고치는 것까지 이 순서로 진행해요.'}</p>
    <ol className={styles.steps}>
      {steps.map((step, index) => <li key={step.title} className={styles.step}>
        <div className={styles.stepText}>
          <span className={styles.stepNumber} aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
          <h3>{step.title}</h3>
          <p>{step.body}</p>
          {project && <Link className={styles.stepLink} to={step.path(project.id)}>{project.name}의 {step.screen} 열기</Link>}
        </div>
        <div className={styles.preview} aria-hidden="true">{step.preview}</div>
      </li>)}
    </ol>
  </>
  if (project) return <details className={styles.guide}>
    <summary><h2>TeamPleSpace 사용 순서</h2></summary>
    {content}
  </details>
  return <section className={styles.guide} aria-labelledby="service-guide">
    <h2 id="service-guide">TeamPleSpace 사용 순서</h2>
    {content}
  </section>
}
