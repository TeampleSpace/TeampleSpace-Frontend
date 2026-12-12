import { ApiError, TransportError } from '../api/client.ts'
import { StatusPanel } from './StatusPanel.tsx'
import { errorMessage } from './errorMessage.ts'

export function RequestError({ error, action }: { error: unknown; action?: React.ReactNode }) {
  // 한도 값이 있으면 앱 껍데기의 한도 안내가 알리므로 여기서는 그리지 않는다
  if (!error || error instanceof ApiError && error.usageLimit) return null
  return <StatusPanel kind="error" title={errorMessage(error)} action={action}
    requestId={error instanceof ApiError || error instanceof TransportError ? error.requestId : undefined} />
}
