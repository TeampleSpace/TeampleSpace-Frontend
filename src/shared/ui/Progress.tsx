import type { ReactNode } from 'react'
import styles from './Progress.module.css'

// 기다리는 작업의 상태 문구와 막대. 진행률을 알면 채워지는 막대와 퍼센트를, 모르면 움직이는 막대를 보인다
// 상태 문구만 알림 영역이라 상태가 바뀔 때만 읽히고 숫자 변화는 읽히지 않는다. action에는 취소 같은 버튼을 둔다
export function Progress({ status, label, value, action }: { status: string; label: string; value?: number; action?: ReactNode }) {
  return <div className={styles.progress}>
    <div className={styles.row}>
      <p role="status">{status}</p>
      {value !== undefined && <span className={styles.percent}>{value}%</span>}
      {action}
    </div>
    <div className={styles.bar} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
      {value === undefined ? <span className={styles.moving} /> : <span style={{ width: `${value}%` }} />}
    </div>
  </div>
}
