const previewPaths = /^\/account\/subscription\/(?:manage|preview\/(?:complete|interrupted))$/
// 운영에서 여는 결제 화면. 결제 확인과 복귀는 고른 플랜과 결제 번호를 쿼리로 받아 함께 돌려준다
const openPaths = /^\/account\/subscription$/
const queryPaths = /^\/(?:account\/subscription\/checkout|billing\/return)$/
const previewReturnKey = 'teamplespace.billing-preview.return'
const previewReturnLifetimeMs = 300_000

// 서버의 소셜 로그인은 결제 화면 주소를 받지 않아 이 탭에 따로 기억해 둔다
export function billingPreviewPath(path: string) {
  const [, rawPath, search = ''] = /^([^?#]*)(\?[^#]*)?/.exec(path) ?? []
  const pathname = rawPath.length > 1 && rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath
  if (queryPaths.test(pathname)) return pathname + search
  return openPaths.test(pathname) || (import.meta.env.DEV && previewPaths.test(pathname)) ? pathname : undefined
}

export function setBillingPreviewReturn(returnTo?: string) {
  try {
    const path = billingPreviewPath(returnTo ?? '')
    if (path) sessionStorage.setItem(previewReturnKey, JSON.stringify({ path, expiresAt: Date.now() + previewReturnLifetimeMs }))
    else sessionStorage.removeItem(previewReturnKey)
  } catch {
    // 저장소를 사용할 수 없으면 계정으로 돌아간다
  }
}

export function takeBillingPreviewReturn() {
  try {
    const stored = sessionStorage.getItem(previewReturnKey)
    sessionStorage.removeItem(previewReturnKey)
    if (!stored) return undefined
    const { path, expiresAt } = JSON.parse(stored)
    if (typeof path === 'string' && typeof expiresAt === 'number' && expiresAt > Date.now()) {
      return billingPreviewPath(path)
    }
  } catch {
    return undefined
  }
}
