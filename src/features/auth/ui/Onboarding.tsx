import { useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router'
import { authApi } from '../../../entities/session/api.ts'
import { requiredDocuments, safeReturnTo } from '../../../entities/session/model.ts'
import { useSession } from '../../../entities/session/sessionContext.ts'
import { AuthLayout } from './AuthLayout.tsx'
import { Field } from '../../../shared/ui/Field.tsx'
import { Button } from '../../../shared/ui/Button.tsx'
import { RequestError } from '../../../shared/ui/RequestError.tsx'
import styles from './Auth.module.css'

// 다시 읽는 동안 다른 계정으로 바뀌면 이전 계정의 이름과 동의를 버린다
export default function Onboarding() {
  const { user } = useSession()
  const [first] = useState(user?.id)
  // 처음 연 계정이 아니면 새로 그린 폼의 이름 칸으로 포커스를 옮긴다
  return <OnboardingForm key={user?.id} replaced={user?.id !== first} />
}

function OnboardingForm({ replaced }: { replaced: boolean }) {
  const { user, capabilities, setUser, refresh } = useSession()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [name, setName] = useState(user?.name ?? '')
  const [accepted, setAccepted] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [error, setError] = useState<unknown>()
  const consent = useRef<HTMLInputElement>(null)
  const [rechecked, setRechecked] = useState(0)
  // 누른 버튼이 사라지므로 다시 읽은 뒤에는 첫 동의 칸으로 포커스를 옮긴다
  useEffect(() => { if (rechecked) consent.current?.focus() }, [rechecked])
  const documents = requiredDocuments(capabilities)
  // 다시 읽기가 실패하면 그사이 계정이 바뀌었을 수 있어 확인이 끝날 때까지 보내지 않는다
  const [unverified, setUnverified] = useState(false)
  const canSubmit = !unverified && documents.length === 2 && documents.every((doc) => accepted[`${doc.type}:${doc.version}`]) && name.trim().length > 0
  const returnTo = safeReturnTo(params.get('returnTo'))
  if (!user) return null
  if (user.onboardingStatus === 'completed') return <Navigate to={returnTo} replace />

  // 입력한 이름과 같은 버전 문서의 동의는 남긴다
  const recheck = () => void refresh({ quiet: true }).then(() => {
    setUnverified(false); setError(undefined); setRechecked((count) => count + 1)
  }, (reason) => { setUnverified(true); setError(reason) })

  async function submit() {
    if (!user || lock.current || !canSubmit) return
    lock.current = true; setBusy(true); setError(undefined)
    try {
      const updated = await authApi.update(name.trim(), user.version, Object.fromEntries(documents.map((doc) => [doc.type, doc.version])))
      setUser(updated)
      navigate(returnTo, { replace: true })
    } catch (reason) { setError(reason) }
    finally { lock.current = false; setBusy(false) }
  }

  return <AuthLayout>
    <h2>어떻게 불러드릴까요?</h2><p>팀원에게 표시할 이름을 정해주세요</p>
    <form className={styles.form} onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <Field label="이름" value={name} onChange={(event) => setName(event.target.value)} maxLength={100} autoComplete="name" required autoFocus={replaced} />
      {documents.length === 0 ? <div className={styles.notice}>
        <p>가입에 필요한 약관을 준비하고 있어요. 문서가 준비되면 가입을 마칠 수 있어요</p>
        <Button variant="text" onClick={recheck}>다시 확인</Button>
      </div> : documents.map((doc, index) => <label className={styles.consent} key={`${doc.type}:${doc.version}`}>
        <input type="checkbox" ref={index === 0 ? consent : undefined} checked={accepted[`${doc.type}:${doc.version}`] ?? false}
          // 값은 누른 때 읽는다. 갱신 함수 안에서 읽으면 그 사이 React가 되돌린 값을 읽을 수 있다
          onChange={(event) => { const checked = event.target.checked; setAccepted((value) => ({ ...value, [`${doc.type}:${doc.version}`]: checked })) }} />
        {doc.type === 'terms' ? '이용약관 동의 (필수)' : '개인정보 수집 및 이용 동의 (필수)'}
      </label>)}
      <div className={styles.links}>{documents.map((doc) => <a href={doc.url} key={doc.type} target="_blank" rel="noopener noreferrer">
        {doc.type === 'terms' ? '이용약관 보기' : '개인정보 처리방침 보기'}
      </a>)}</div>
      <Button type="submit" disabled={!canSubmit} loading={busy}>동의 후 시작하기</Button>
    </form>
    <RequestError error={error} action={<Button variant="text" onClick={recheck}>최신 정보 확인</Button>} />
    <Button variant="text" disabled={busy} onClick={() => void authApi.logout().then(() => {
      setUser(null)
      const refreshing = refresh()
      navigate('/login', { replace: true })
      return refreshing
    }).catch(setError)}>로그아웃</Button>
  </AuthLayout>
}
