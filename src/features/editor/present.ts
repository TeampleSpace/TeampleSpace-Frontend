// 발표 화면의 넘기기 계산. 화면 없이 순서만 다룬다
export type Move = 'next' | 'prev' | 'first' | 'last'
// ended는 마지막 슬라이드 다음에 보이는 끝 화면이다
export type Position = { index: number; ended: boolean }
export type Command = Move | 'exit' | 'notes'

const keys: Record<string, Command> = {
  ArrowRight: 'next', ArrowDown: 'next', ' ': 'next', PageDown: 'next', Enter: 'next',
  ArrowLeft: 'prev', ArrowUp: 'prev', PageUp: 'prev', Backspace: 'prev',
  Home: 'first', End: 'last', Escape: 'exit', n: 'notes', N: 'notes', 'ㅜ': 'notes',
}

export const commandOf = (key: string): Command | undefined => keys[key]

// 한 칸 움직인 자리. 끝 화면에서 다음을 누르면 발표를 끝내는 뜻으로 'exit'를 돌려준다
export function step(position: Position, move: Move, count: number): Position | 'exit' {
  const last = Math.max(0, count - 1)
  if (move === 'first') return { index: 0, ended: false }
  if (move === 'last') return { index: last, ended: false }
  if (move === 'prev') return position.ended ? { index: last, ended: false } : { index: Math.max(0, position.index - 1), ended: false }
  if (position.ended) return 'exit'
  return position.index >= last ? { index: last, ended: true } : { index: position.index + 1, ended: false }
}

// 보던 슬라이드의 자리. 목록에서 빠졌으면 그 자리를 이어받은 다음 슬라이드로 옮기고 맨 끝이었으면 새 마지막이다
export function settle(ids: string[], id: string, index: number): number {
  const found = ids.indexOf(id)
  return found >= 0 ? found : Math.min(index, Math.max(0, ids.length - 1))
}
