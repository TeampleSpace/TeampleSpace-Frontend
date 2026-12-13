import { Link } from 'react-router'
import type { Project } from '../../../entities/project/model.ts'
import styles from './Projects.module.css'

// 팀원 관리와 프로젝트 설정은 프로젝트 안의 왼쪽 메뉴에서 연다
export function ProjectCard({ project }: { project: Project }) {
  return <article className={`${styles.card} ${styles.projectCard}`}>
    <p className={styles.small}>최근 변경 {new Date(project.updatedAt).toLocaleDateString('ko-KR')}</p>
    <h2><Link to={`/projects/${project.id}`}>{project.name}</Link></h2>
    {project.topic && <p className={styles.topic}>{project.topic}</p>}
    <p className={styles.muted}>팀원 {project.memberCount}명</p>
  </article>
}
