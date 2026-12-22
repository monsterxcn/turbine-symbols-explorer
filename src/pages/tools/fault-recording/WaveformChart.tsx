import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { FltChannel, FltRecord } from '../../../lib/converter/flt'
import { channelStats, formatMs, formatSample, niceStep } from '../../../lib/converter/stats'

/** 通道配色：沿用 Observer 录波窗口的顺序（绿、黄、蓝、红、紫、青…），在浅色与深色背景上都可辨认 */
const CHANNEL_COLORS = ['#13a05e', '#d49a0a', '#2f7be6', '#e04545', '#a35de0', '#0aa3b5', '#ef7a1a', '#7088a8', '#3fb87a', '#e0609e']

const GUTTER_LEFT = 72
const GUTTER_RIGHT = 14
const TOP = 6
const AXIS_HEIGHT = 30
const ANALOG_HEIGHT = 66
const DIGITAL_HEIGHT = 26
const LANE_GAP = 8
const MERGED_HEIGHT = 320
const MIN_SPAN = 8

const colorOf = (channel: FltChannel) => CHANNEL_COLORS[channel.index % CHANNEL_COLORS.length]

interface Lane {
  channel: FltChannel
  top: number
  height: number
  low: number
  high: number
}

type ValueMode = 'engineering' | 'raw'
/** split 每个通道一条泳道；merged 勾选的通道叠加在同一张图上 */
type Layout = 'split' | 'merged'
/** 合并显示时的纵轴：shared 共用同一刻度；own 每条曲线按自身范围缩放 */
type MergedAxis = 'shared' | 'own'

/** 分开 / 合并在本次会话内跨录波保持，逐条对比多份录波时不必反复切换 */
let lastLayout: Layout = 'split'

/** 当前显示范围内的最小 / 最大值 */
function extent(values: Float64Array, start: number, end: number): [number, number] {
  let low = Infinity
  let high = -Infinity
  for (let i = start; i <= end; i++) {
    const value = values[i]
    if (value < low) low = value
    if (value > high) high = value
  }
  return [low, high]
}

/** 上下留白；水平直线时按数值大小留出空间 */
function padded([low, high]: [number, number]): [number, number] {
  if (low === high) {
    const pad = Math.abs(low) * 0.1 || 1
    return [low - pad, high + pad]
  }
  const pad = (high - low) * 0.08
  return [low - pad, high + pad]
}

/**
 * 故障录波波形，共用时间轴（毫秒，0 为触发点），可切换工程值 / 原始值。
 * 默认每个通道一条独立纵轴的泳道（按当前显示范围内的最小 / 最大值自动缩放）；
 * “合并”把勾选的通道叠加到同一张图上，单位相同时可共用纵轴，否则各自缩放以比较形状与时序。
 * 拖动框选放大、双击或“复位”恢复全程；悬停显示游标处数值，点击固定游标；
 * 聚焦后可用 ←/→ 移动游标、+/- 缩放、0 复位。
 */
export function WaveformChart({ record }: { record: FltRecord }) {
  const { channels, points, triggerIndex, samplePeriodMs } = record
  const [mode, setMode] = useState<ValueMode>('engineering')
  const [layout, setLayoutState] = useState<Layout>(lastLayout)
  const setLayout = (next: Layout) => {
    lastLayout = next
    setLayoutState(next)
  }
  const [axisChoice, setAxisChoice] = useState<MergedAxis | null>(null)
  /** 合并显示时悬停图例突出对应曲线 */
  const [focused, setFocused] = useState<number | null>(null)
  const valuesOf = (channel: FltChannel) => (mode === 'raw' ? channel.raw : channel.samples)
  /** 工程值下的 bit 通道固定 0/1 纵轴 */
  const isBinary = (channel: FltChannel) => channel.kind === 'digital' && mode === 'engineering'
  const [visible, setVisible] = useState<Set<number>>(() => new Set(channels.map((channel) => channel.index)))
  const [range, setRange] = useState<[number, number]>([0, points - 1])
  const [hover, setHover] = useState<number | null>(null)
  const [pinned, setPinned] = useState<number | null>(null)
  const [selection, setSelection] = useState<[number, number] | null>(null)
  const dragRef = useRef<{ from: number; moved: boolean } | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(760)

  useEffect(() => {
    const element = wrapRef.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(320, Math.floor(entry.contentRect.width))))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const stats = useMemo(
    () => channels.map((channel) => channelStats(channel, triggerIndex, mode === 'raw' ? channel.raw : channel.samples)),
    [channels, triggerIndex, mode],
  )
  const [start, end] = range
  const span = Math.max(1, end - start)
  const plotWidth = Math.max(80, width - GUTTER_LEFT - GUTTER_RIGHT)
  const xOf = (index: number) => GUTTER_LEFT + ((index - start) / span) * plotWidth
  const cursor = hover ?? pinned
  const trigger = Math.min(triggerIndex, points - 1)
  const msOf = (index: number) => (index - trigger) * samplePeriodMs
  const signedMs = (index: number) => `${index >= trigger ? '+' : ''}${formatMs(msOf(index))}`

  const unitOf = (channel: FltChannel) => (mode === 'raw' ? '' : channel.unit)
  const merged = layout === 'merged'
  const shown = channels.filter((channel) => visible.has(channel.index))
  const units = new Set(shown.map(unitOf))
  /** 只有单位全部相同时才能共用纵轴；默认在工程值且有物理单位时共用 */
  const canShare = shown.length > 0 && units.size === 1
  const sharedUnit = canShare ? [...units][0] : ''
  const axis: MergedAxis =
    axisChoice === 'own' || !canShare ? 'own' : axisChoice === 'shared' || (mode === 'engineering' && sharedUnit) ? 'shared' : 'own'

  const lanes = useMemo(() => {
    const result: Lane[] = []
    const binaryOf = (channel: FltChannel) => channel.kind === 'digital' && mode === 'engineering'
    const valuesFor = (channel: FltChannel) => (mode === 'raw' ? channel.raw : channel.samples)
    const ownRange = (channel: FltChannel): [number, number] =>
      binaryOf(channel) ? [0, 1] : padded(extent(valuesFor(channel), start, end))
    const list = channels.filter((channel) => visible.has(channel.index))
    if (merged) {
      let common: [number, number] | null = null
      if (axis === 'shared' && list.length) {
        let low = Infinity
        let high = -Infinity
        for (const channel of list) {
          const [a, b] = extent(valuesFor(channel), start, end)
          low = Math.min(low, a)
          high = Math.max(high, b)
        }
        common = padded([low, high])
      }
      for (const channel of list) {
        const [low, high] = common ?? ownRange(channel)
        result.push({ channel, top: TOP, height: MERGED_HEIGHT, low, high })
      }
      return result
    }
    let top = TOP
    for (const channel of list) {
      const height = binaryOf(channel) ? DIGITAL_HEIGHT : ANALOG_HEIGHT
      const [low, high] = ownRange(channel)
      result.push({ channel, top, height, low, high })
      top += height + LANE_GAP
    }
    return result
  }, [channels, visible, start, end, mode, merged, axis])

  const plotBottom = merged
    ? TOP + MERGED_HEIGHT
    : lanes.length
      ? lanes[lanes.length - 1].top + lanes[lanes.length - 1].height
      : TOP + 40
  const height = plotBottom + AXIS_HEIGHT
  /** 合并且共用纵轴时的数值刻度 */
  const valueTicks = useMemo(() => {
    if (!merged || axis !== 'shared' || !lanes.length) return []
    const { low, high } = lanes[0]
    const step = niceStep(high - low, 5, Number.EPSILON)
    const result: number[] = []
    for (let k = Math.ceil(low / step - 1e-9); k * step <= high + 1e-9; k++) result.push(Number((k * step).toPrecision(12)))
    return result
  }, [merged, axis, lanes])

  /** 数值在泳道内的纵坐标（开关量上下多留一点边） */
  const yIn = (lane: Lane, value: number) => {
    const inset = isBinary(lane.channel) ? 4 : 2
    return lane.top + inset + (1 - (value - lane.low) / (lane.high - lane.low)) * (lane.height - inset * 2)
  }

  const pathOf = (lane: Lane) => {
    const values = valuesOf(lane.channel)
    let d = `M${xOf(start).toFixed(1)},${yIn(lane, values[start]).toFixed(1)}`
    for (let i = start + 1; i <= end; i++) {
      const x = xOf(i).toFixed(1)
      const y = yIn(lane, values[i]).toFixed(1)
      d += lane.channel.kind === 'digital' ? `H${x}V${y}` : `L${x},${y}`
    }
    return d
  }

  /** 时间刻度（毫秒，相对触发点），步长不小于一个采样周期 */
  const ticks = useMemo(() => {
    const from = (start - trigger) * samplePeriodMs
    const to = (end - trigger) * samplePeriodMs
    const step = niceStep(to - from, Math.max(2, Math.floor(plotWidth / 90)), samplePeriodMs)
    const result: number[] = []
    for (let k = Math.ceil(from / step - 1e-9); k * step <= to + 1e-9; k++) result.push(Number((k * step).toPrecision(12)))
    return result
  }, [plotWidth, start, end, trigger, samplePeriodMs])
  const xOfMs = (ms: number) => xOf(trigger + ms / samplePeriodMs)

  const indexAt = (clientX: number) => {
    const rect = svgRef.current!.getBoundingClientRect()
    // 按实际显示宽度换算，页面被缩放（浏览器缩放、CSS transform）时游标仍对准
    const x = ((clientX - rect.left) * width) / Math.max(1, rect.width)
    const ratio = (x - GUTTER_LEFT) / plotWidth
    return Math.min(end, Math.max(start, Math.round(start + ratio * span)))
  }

  const zoomTo = (from: number, to: number) => {
    let a = Math.max(0, Math.min(from, to))
    let b = Math.min(points - 1, Math.max(from, to))
    if (b - a < MIN_SPAN) {
      const center = (a + b) / 2
      a = Math.max(0, Math.round(center - MIN_SPAN / 2))
      b = Math.min(points - 1, a + MIN_SPAN)
    }
    setRange([a, b])
  }
  const zoomBy = (factor: number) => {
    const center = cursor ?? (start + end) / 2
    const half = (span * factor) / 2
    zoomTo(Math.round(center - half), Math.round(center + half))
  }
  const reset = () => setRange([0, points - 1])

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const index = indexAt(event.clientX)
    dragRef.current = { from: index, moved: false }
  }
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const index = indexAt(event.clientX)
    setHover(index)
    const drag = dragRef.current
    if (drag && Math.abs(index - drag.from) >= 2) {
      drag.moved = true
      setSelection([drag.from, index])
    }
  }
  const onPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current
    dragRef.current = null
    setSelection(null)
    if (!drag) return
    const index = indexAt(event.clientX)
    if (drag.moved && Math.abs(index - drag.from) >= 2) zoomTo(drag.from, index)
    else setPinned(index)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = pinned ?? trigger
    const stepSize = event.shiftKey ? Math.max(1, Math.round(span / 20)) : 1
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const next = Math.min(points - 1, Math.max(0, current + (event.key === 'ArrowLeft' ? -stepSize : stepSize)))
      // 键盘操作时以固定游标为准，不让鼠标停留位置盖住
      setHover(null)
      setPinned(next)
      if (next < start || next > end) zoomTo(next - span / 2, next + span / 2)
    } else if (event.key === '+' || event.key === '=') zoomBy(0.5)
    else if (event.key === '-') zoomBy(2)
    else if (event.key === '0') reset()
    else return
    event.preventDefault()
  }

  const toggle = (index: number) => {
    const next = new Set(visible)
    if (next.has(index)) next.delete(index)
    else next.add(index)
    setVisible(next)
  }
  const valueIndex = cursor ?? trigger
  const cursorLabel = cursor === null ? '触发点' : `${signedMs(cursor)} ms`
  const dimmed = (channel: FltChannel) => merged && focused !== null && focused !== channel.index

  return (
    <div className="wave">
      <div className="wave-legend" role="group" aria-label="录波通道">
        <div className="wl-head">
          <span>通道 <small>{visible.size}/{channels.length}</small></span>
          <button type="button" onClick={() => setVisible(new Set(channels.map((channel) => channel.index)))}>全选</button>
          <button type="button" onClick={() => setVisible(new Set())}>清空</button>
        </div>
        <div className="wl-cursor">数值 · {cursorLabel}</div>
        {channels.map((channel) => {
          const s = stats[channel.index]
          const on = visible.has(channel.index)
          return (
            <label
              key={channel.index}
              className={`wl-item ${on ? '' : 'off'}`}
              title={channel.name ? `${channel.name} · 0x${channel.address.toString(16).toUpperCase()}` : undefined}
              onMouseEnter={() => setFocused(channel.index)}
              onMouseLeave={() => setFocused(null)}
            >
              <input type="checkbox" checked={on} onChange={() => toggle(channel.index)} />
              <span className="wl-swatch" style={{ background: colorOf(channel) }} aria-hidden />
              <span className="wl-name">
                <b>{channel.label}</b>
                <small>
                  {isBinary(channel) ? `开关量 · 跳变 ${s.transitions.length} 次` : `${formatSample(s.min)} ~ ${formatSample(s.max)}${unitOf(channel) ? ` ${unitOf(channel)}` : ''}`}
                </small>
              </span>
              <span className="wl-value">
                {formatSample(valuesOf(channel)[valueIndex])}
                {unitOf(channel) && <small>{unitOf(channel)}</small>}
              </span>
            </label>
          )
        })}
      </div>

      <div className="wave-main">
        <div className="wave-toolbar">
          <span className="wave-range">
            显示 {formatMs(msOf(start))} ~ {formatMs(msOf(end))} ms
            <small>共 {points} 点 · 采样周期 {formatMs(samplePeriodMs)} ms · 0 = 触发点</small>
          </span>
          <span className="wave-mode" role="group" aria-label="数值">
            <button type="button" aria-pressed={mode === 'engineering'} onClick={() => setMode('engineering')} title="按 .dev 的类型与 Q 格式换算后的值">工程值</button>
            <button type="button" aria-pressed={mode === 'raw'} onClick={() => setMode('raw')} title="录波槽内的原始整数 / 浮点值">原始值</button>
          </span>
          <span className="wave-mode" role="group" aria-label="曲线布局">
            <button type="button" aria-pressed={!merged} onClick={() => setLayout('split')} title="每个通道一条泳道，各自纵轴">分开</button>
            <button type="button" aria-pressed={merged} onClick={() => setLayout('merged')} title="把左侧勾选的通道叠加到同一张图上对比">合并</button>
          </span>
          {merged && (
            <span className="wave-mode" role="group" aria-label="合并后的纵轴">
              <button
                type="button"
                aria-pressed={axis === 'shared'}
                disabled={!canShare}
                onClick={() => setAxisChoice('shared')}
                title={canShare ? '所有曲线使用同一纵轴刻度，可直接比较数值' : '勾选的通道单位不同，不能共用纵轴'}
              >
                共用纵轴
              </button>
              <button
                type="button"
                aria-pressed={axis === 'own'}
                onClick={() => setAxisChoice('own')}
                title="每条曲线按自身在显示范围内的最小 / 最大值缩放，便于比较形状与时序"
              >
                各自缩放
              </button>
            </span>
          )}
          <button type="button" onClick={() => zoomBy(0.5)} disabled={span <= MIN_SPAN}>放大</button>
          <button type="button" onClick={() => zoomBy(2)} disabled={start === 0 && end === points - 1}>缩小</button>
          <button type="button" onClick={reset} disabled={start === 0 && end === points - 1}>复位</button>
          {pinned !== null && <button type="button" onClick={() => setPinned(null)}>取消游标</button>}
          {merged && (
            <span className="wave-hint">
              已合并左侧勾选的 {lanes.length} 条曲线，只勾选要对比的通道更清楚；悬停通道名可突出对应曲线
            </span>
          )}
        </div>
        <div
          className="wave-plot"
          ref={wrapRef}
          tabIndex={0}
          role="group"
          aria-roledescription="波形图"
          aria-label={`故障录波波形，${lanes.length} 个通道${merged ? `合并显示（${axis === 'shared' ? '共用纵轴' : '各自缩放'}）` : ''}，${formatMs(msOf(start))} 到 ${formatMs(msOf(end))} 毫秒；方向键移动游标，加减号缩放，0 复位`}
          onKeyDown={onKeyDown}
        >
          {lanes.length === 0 ? (
            <div className="wave-empty">未选择通道</div>
          ) : (
            <svg
              ref={svgRef}
              width={width}
              height={height}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerLeave={() => !dragRef.current && setHover(null)}
              onDoubleClick={reset}
            >
              {ticks.map((ms) => (
                <line key={`g${ms}`} className="wave-grid" x1={xOfMs(ms)} x2={xOfMs(ms)} y1={TOP} y2={plotBottom} />
              ))}
              {merged ? (
                <g>
                  <rect className="wave-lane" x={GUTTER_LEFT} y={TOP} width={plotWidth} height={MERGED_HEIGHT} />
                  {axis === 'shared' ? (
                    <>
                      {valueTicks.map((value) => (
                        <g key={`v${value}`}>
                          <line
                            className={value === 0 ? 'wave-zero' : 'wave-grid'}
                            x1={GUTTER_LEFT}
                            x2={GUTTER_LEFT + plotWidth}
                            y1={yIn(lanes[0], value)}
                            y2={yIn(lanes[0], value)}
                          />
                          <text className="wave-axis-label" x={GUTTER_LEFT - 6} y={yIn(lanes[0], value) + 3} textAnchor="end">
                            {formatSample(value)}
                          </text>
                        </g>
                      ))}
                      {sharedUnit && (
                        <text className="wave-axis-label" x={GUTTER_LEFT + 6} y={TOP + 12}>{sharedUnit}</text>
                      )}
                    </>
                  ) : (
                    <text className="wave-axis-label" x={GUTTER_LEFT - 6} y={TOP + MERGED_HEIGHT / 2} textAnchor="end">
                      <tspan x={GUTTER_LEFT - 6}>各自</tspan>
                      <tspan x={GUTTER_LEFT - 6} dy="1.3em">缩放</tspan>
                    </text>
                  )}
                  {lanes.map((lane) => (
                    <path
                      key={lane.channel.index}
                      d={pathOf(lane)}
                      fill="none"
                      stroke={colorOf(lane.channel)}
                      strokeWidth={focused === lane.channel.index ? 2.2 : 1.4}
                      strokeOpacity={dimmed(lane.channel) ? 0.18 : 1}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                </g>
              ) : lanes.map((lane) => {
                const { channel, top, height: laneHeight, low, high } = lane
                const color = colorOf(channel)
                const zeroY = low < 0 && high > 0 ? top + 2 + (high / (high - low)) * (laneHeight - 4) : null
                return (
                  <g key={channel.index}>
                    <rect className="wave-lane" x={GUTTER_LEFT} y={top} width={plotWidth} height={laneHeight} />
                    {zeroY !== null && <line className="wave-zero" x1={GUTTER_LEFT} x2={GUTTER_LEFT + plotWidth} y1={zeroY} y2={zeroY} />}
                    <path d={pathOf(lane)} fill="none" stroke={color} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
                    <text className="wave-lane-label" x={GUTTER_LEFT + 6} y={top + 12} fill={color}>
                      {channel.label}
                      {unitOf(channel) ? ` (${unitOf(channel)})` : ''}
                    </text>
                    {!isBinary(channel) ? (
                      <>
                        <text className="wave-axis-label" x={GUTTER_LEFT - 6} y={top + 10} textAnchor="end">{formatSample(Number(high.toPrecision(4)))}</text>
                        <text className="wave-axis-label" x={GUTTER_LEFT - 6} y={top + laneHeight - 2} textAnchor="end">{formatSample(Number(low.toPrecision(4)))}</text>
                      </>
                    ) : (
                      <text className="wave-axis-label" x={GUTTER_LEFT - 6} y={top + laneHeight / 2 + 4} textAnchor="end">0/1</text>
                    )}
                  </g>
                )
              })}
              {trigger >= start && trigger <= end && (
                <g className="wave-trigger">
                  <line x1={xOf(trigger)} x2={xOf(trigger)} y1={TOP} y2={plotBottom} />
                  <text x={xOf(trigger) + 4} y={plotBottom + 27}>触发</text>
                </g>
              )}
              {selection && (
                <rect
                  className="wave-selection"
                  x={xOf(Math.min(...selection))}
                  y={TOP}
                  width={Math.abs(xOf(selection[1]) - xOf(selection[0]))}
                  height={plotBottom - TOP}
                />
              )}
              {cursor !== null && (
                <g className={`wave-cursor ${hover === null ? 'pinned' : ''}`}>
                  <line x1={xOf(cursor)} x2={xOf(cursor)} y1={TOP} y2={plotBottom} />
                  {lanes.map((lane) => {
                    const { channel } = lane
                    return <circle key={channel.index} cx={xOf(cursor)} cy={yIn(lane, valuesOf(channel)[cursor])} r={3} fill={colorOf(channel)} opacity={dimmed(channel) ? 0.25 : 1} />
                  })}
                </g>
              )}
              <g className="wave-axis">
                <line x1={GUTTER_LEFT} x2={GUTTER_LEFT + plotWidth} y1={plotBottom + 1} y2={plotBottom + 1} />
                {ticks.map((ms) => (
                  <text key={`t${ms}`} x={xOfMs(ms)} y={plotBottom + 13} textAnchor="middle">{formatMs(ms)}</text>
                ))}
                {/* 让开刻度区起点处居中的第一个刻度值 */}
                <text x={GUTTER_LEFT - 18} y={plotBottom + 13} textAnchor="end">ms</text>
              </g>
            </svg>
          )}
        </div>
      </div>
    </div>
  )
}
