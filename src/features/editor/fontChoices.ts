import { useEffect, useState } from 'react'
import { designApi } from '../design/api.ts'
import { fontsApi } from '../design/fontsApi.ts'

export type FontChoice = { family: string; label: string }

export const projectFont = 'ProjectFont-'

// 디자인 설정과 같은 글꼴 선택지. 서버가 주는 기본 글꼴과 프로젝트에 올린 글꼴이다
// 글상자를 처음 고를 때 한 번 받고 못 받으면 지금 글꼴만 보여 준다
export function useFontChoices(projectId: string, needed: boolean) {
  const [choices, setChoices] = useState<{ projectId: string; items: FontChoice[] }>()
  const loaded = choices?.projectId === projectId
  useEffect(() => {
    if (!needed || loaded) return
    const controller = new AbortController()
    void designApi.catalog(controller.signal).then(async ({ allowedFonts, projectFontsEnabled }) => {
      const uploaded = projectFontsEnabled ? (await fontsApi.list(projectId, controller.signal)).items : []
      return [
        ...allowedFonts.map((family) => ({ family, label: family })),
        ...uploaded.map((font) => ({ family: projectFont + font.id, label: font.fileName.replace(/\.(ttf|otf)$/i, '') })),
      ]
    }).catch(() => []).then((items) => {
      if (!controller.signal.aborted) setChoices({ projectId, items })
    })
    return () => controller.abort()
  }, [projectId, needed, loaded])
  return loaded ? choices.items : []
}
