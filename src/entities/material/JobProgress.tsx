import { Progress } from '../../shared/ui/Progress.tsx'
import { jobPercent, type Job } from './model.ts'
import styles from './JobProgress.module.css'

// 진행 중인 생성 작업의 상태와 진행률
export function JobProgress({ job, label }: { job: Job; label: string }) {
  const status = job.cancelRequestedAt ? '취소 요청을 확인하고 있어요'
    : job.status === 'queued' ? '생성 순서를 기다리고 있어요' : '생성하고 있어요'
  return <div className={styles.box}><Progress status={status} label={label} value={jobPercent(job)} /></div>
}
