import { useOutletContext } from 'react-router'

export type CurrentProject = { id: string; name: string } | null
export type SlideViewer = { userId: string; name: string; slideId: string; color: string }
export type ViewedSlide = { projectId: string; slideId: string } | null

export function useShell() {
  return useOutletContext<{
    setCurrentProject: (project: CurrentProject) => void
    setViewedSlide: (slide: ViewedSlide) => void
    slideViewers: SlideViewer[]
  }>()
}
