import { useState } from 'react'
import { CHART_LIMITS, chartKinds, type ChartContent, type ChartKind, type ChartStyle } from '../../../entities/presentation/chart.ts'
import {
  addCategory, addSeries, removeCategory, removeSeries, renameCategory, renameSeries, setKind, setPaletteColor, setTitle, setValue,
  type Edit,
} from '../../../entities/presentation/chartEdit.ts'
import styles from './ChartPanel.module.css'
import { ColorField } from './ShapeAppearance.tsx'

const kindNames: Record<ChartKind, string> = { bar: '막대', line: '꺾은선', pie: '원' }

// 입력하는 동안에는 지우는 중인 빈 값도 그대로 보이고 칸을 떠나면 저장된 값으로 돌아온다
function Cell({ label, value, disabled, onText, onLeave }: {
  label: string
  value: string
  disabled: boolean
  onText: (text: string) => void
  onLeave: () => void
}) {
  const [draft, setDraft] = useState<string>()
  return (
    <input aria-label={label} value={draft ?? value} disabled={disabled} spellCheck={false} autoComplete="off"
      onChange={(event) => { setDraft(event.target.value); onText(event.target.value) }}
      onBlur={() => { setDraft(undefined); onLeave() }}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} />
  )
}

// 차트 편집 패널. 바뀐 content와 style을 돌려주기만 하고 저장은 부르는 쪽이 한다
// 고르는 값은 바로 한 단계로 끝내고 입력하는 값은 칸을 떠날 때 끝낸다
export function ChartPanel({ content, style, disabled = false, onContent, onChange, onDone }: {
  content: ChartContent
  style: ChartStyle
  disabled?: boolean
  onContent: (content: ChartContent) => void
  onChange: (style: ChartStyle) => void
  onDone: () => void
}) {
  const [notice, setNotice] = useState<string | null>(null)
  function run<T>(edit: Edit<T>, apply: (value: T) => void, finish: boolean) {
    if ('reason' in edit) return setNotice(edit.reason)
    setNotice(null)
    apply(edit.value)
    if (finish) onDone()
  }
  const edit = (next: Edit, finish = true) => run(next, onContent, finish)
  const leave = () => { setNotice(null); onDone() }
  const pie = content.kind === 'pie'
  // 팔레트는 계열 순서대로 쓰고 원은 항목 순서대로 쓴다
  const colored = (pie ? content.categories : content.series.map((series) => series.name)).slice(0, CHART_LIMITS.palette)

  return (
    <div role="group" aria-label="차트" className={styles.panel}>
      <div className={styles.row}>
        <select aria-label="차트 종류" value={content.kind} disabled={disabled}
          onChange={(event) => edit(setKind(content, event.target.value as ChartKind))}>
          {chartKinds.map((kind) => <option key={kind} value={kind}>{kindNames[kind]}</option>)}
        </select>
        <label>제목
          <Cell label="차트 제목" value={content.title ?? ''} disabled={disabled}
            onText={(text) => edit(setTitle(content, text), false)} onLeave={leave} />
        </label>
        <label><input type="checkbox" checked={style.showLegend !== false} disabled={disabled}
          onChange={(event) => { onChange({ ...style, showLegend: event.target.checked }); onDone() }} />범례 보이기</label>
        <label><input type="checkbox" checked={style.showValues === true} disabled={disabled}
          onChange={(event) => { onChange({ ...style, showValues: event.target.checked }); onDone() }} />값 보이기</label>
      </div>

      <div className={styles.tableBox}>
        <table className={styles.table}>
          <caption>항목과 계열</caption>
          <thead>
            <tr>
              <th scope="col"><span className={styles.hidden}>항목</span></th>
              {content.series.map((series, s) => (
                <th key={s} scope="col">
                  <Cell label={`계열 ${s + 1} 이름`} value={series.name} disabled={disabled}
                    onText={(text) => edit(renameSeries(content, s, text), false)} onLeave={leave} />
                  <button type="button" aria-label={`계열 ${s + 1} 지우기`} disabled={disabled} onClick={() => edit(removeSeries(content, s))}>지우기</button>
                </th>
              ))}
              <th scope="col">
                <button type="button" disabled={disabled} onClick={() => edit(addSeries(content))}>계열 넣기</button>
              </th>
            </tr>
          </thead>
          <tbody>
            {content.categories.map((name, c) => (
              <tr key={c}>
                <th scope="row">
                  <Cell label={`항목 ${c + 1} 이름`} value={name} disabled={disabled}
                    onText={(text) => edit(renameCategory(content, c, text), false)} onLeave={leave} />
                </th>
                {content.series.map((series, s) => (
                  <td key={s}>
                    <Cell label={`항목 ${c + 1} 계열 ${s + 1} 값`} value={String(series.values[c] ?? 0)} disabled={disabled}
                      onText={(text) => edit(setValue(content, s, c, text), false)} onLeave={leave} />
                  </td>
                ))}
                <td>
                  <button type="button" aria-label={`항목 ${c + 1} 지우기`} disabled={disabled} onClick={() => edit(removeCategory(content, c))}>지우기</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" disabled={disabled} onClick={() => edit(addCategory(content))}>항목 넣기</button>
      </div>
      {pie && content.series.length > 1 && <p className={styles.hint}>원 차트는 첫 계열만 그려요. 나머지 계열은 저장만 해요</p>}

      <div role="group" aria-label="차트 색" className={styles.row}>
        <ColorField label="글자 색상" text="글자" color={style.color} disabled={disabled} onChange={(color) => onChange({ ...style, color })} />
        {colored.map((name, index) => (
          <ColorField key={index} label={`${pie ? '항목' : '계열'} ${index + 1} 색상`} text={name || `${index + 1}`} disabled={disabled}
            color={style.palette[index % style.palette.length]}
            onChange={(color) => run(setPaletteColor(style, index, color), onChange, false)} />
        ))}
      </div>
      <p role="status" className={styles.notice}>{notice}</p>
    </div>
  )
}
