import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { FltChannel, FltRecord } from '../../../lib/converter/flt'
import { channelStats, formatSample, niceStep } from '../../../lib/converter/stats'

/** 通道配色：沿用 Observer 录波窗口的顺序（绿、黄、蓝、红、紫、青…），在浅色与深色背景上都可辨认 */
const CHANNEL_COLORS = ['#13a05e', '#d49a0a', '#2f7be6', '#e04545', '#a35de0', '#0aa3b5', '#ef7a1a', '#7088a8', '#3fb87a', '#e0609e']

const GUTTER_LEFT = 72
const GUTTER_RIGHT = 14
const TOP = 6
const AXIS_HEIGHT = 30
const ANALOG_HEIGHT = 66
const DIGITAL_HEIGHT = 26
const LANE_GAP = 8
const MIN_SPAN = 8

const colorOf = (channel: FltChannel) => CHANNEL_COLORS[channel.index % CHANNEL_COLORS.length]

interface Lane {
  channel: FltChannel
  top: number
  height: number
  low: number
  high: number
}

/**
 * 故障录波波形：每个通道一条独立纵轴的泳道，共用横轴（采样点，0 为触发点）。
 * 拖动框选放大、双击或“复位”恢复全程；悬停显示游标处数值，点击固定游标；
 * 聚焦后可用 ←/→ 移动游标、+/- 缩放、0 复位。
 */
export function WaveformChart({ record }: { record: FltRecord }) {
  const { channels, points, triggerIndex } = record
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

  const stats = useMemo(() => channels.map((channel) => channelStats(channel, triggerIndex)), [channels, triggerIndex])
  const [start, end] = range
  const span = Math.max(1, end - start)
  const plotWidth = Math.max(80, width - GUTTER_LEFT - GUTTER_RIGHT)
  const xOf = (index: number) => GUTTER_LEFT + ((index - start) / span) * plotWidth
  const cursor = hover ?? pinned
  const trigger = Math.min(triggerIndex, points - 1)

  const lanes = useMemo(() => {
    const result: Lane[] = []
    let top = TOP
    for (const channel of channels) {
      if (!visible.has(channel.index)) continue
      const height = channel.kind === 'digital' ? DIGITAL_HEIGHT : ANALOG_HEIGHT
      let low = Infinity
      let high = -Infinity
      for (let i = start; i <= end; i++) {
        const value = channel.samples[i]
        if (value < low) low = value
        if (value > high) high = value
      }
      if (channel.kind === 'digital') {
        low = 0
        high = 1
      } else if (low === high) {
        const pad = Math.abs(low) * 0.1 || 1
        low -= pad
        high += pad
      } else {
        const pad = (high - low) * 0.08
        low -= pad
        high += pad
      }
      result.push({ channel, top, height, low, high })
      top += height + LANE_GAP
    }
    return result
  }, [channels, visible, start, end])

  const plotBottom = lanes.length ? lanes[lanes.length - 1].top + lanes[lanes.length - 1].height : TOP + 40
  const height = plotBottom + AXIS_HEIGHT

  const pathOf = (lane: Lane) => {
    const { channel, top, height: laneHeight, low, high } = lane
    const inset = channel.kind === 'digital' ? 4 : 2
    const yOf = (value: number) => top + inset + (1 - (value - low) / (high - low)) * (laneHeight - inset * 2)
    let d = `M${xOf(start).toFixed(1)},${yOf(channel.samples[start]).toFixed(1)}`
    for (let i = start + 1; i <= end; i++) {
      const x = xOf(i).toFixed(1)
      const y = yOf(channel.samples[i]).toFixed(1)
      d += channel.kind === 'digital' ? `H${x}V${y}` : `L${x},${y}`
    }
    return d
  }

  const ticks = useMemo(() => {
    const step = niceStep(span, Math.max(2, Math.floor(plotWidth / 90)))
    const result: number[] = []
    for (let rel = Math.ceil((start - trigger) / step) * step; rel <= end - trigger; rel += step) result.push(rel)
    return result
  }, [span, plotWidth, start, end, trigger])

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
  const cursorLabel = cursor === null ? '触发点' : `第 ${cursor - trigger >= 0 ? '+' : ''}${cursor - trigger} 点`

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
            <label key={channel.index} className={`wl-item ${on ? '' : 'off'}`} title={channel.name ? `${channel.name} · 0x${channel.address.toString(16).toUpperCase()}` : undefined}>
              <input type="checkbox" checked={on} onChange={() => toggle(channel.index)} />
              <span className="wl-swatch" style={{ background: colorOf(channel) }} aria-hidden />
              <span className="wl-name">
                <b>{channel.label}</b>
                <small>
                  {channel.kind === 'digital' ? `数字量 · 跳变 ${s.transitions.length} 次` : `${formatSample(s.min)} ~ ${formatSample(s.max)}${channel.unit ? ` ${channel.unit}` : ''}`}
                </small>
              </span>
              <span className="wl-value">
                {formatSample(channel.samples[valueIndex])}
                {channel.unit && <small>{channel.unit}</small>}
              </span>
            </label>
          )
        })}
      </div>

      <div className="wave-main">
        <div className="wave-toolbar">
          <span className="wave-range">
            显示第 {start - trigger} ~ {end - trigger} 点 <small>共 {points} 点 · 0 = 触发点</small>
          </span>
          <button type="button" onClick={() => zoomBy(0.5)} disabled={span <= MIN_SPAN}>放大</button>
          <button type="button" onClick={() => zoomBy(2)} disabled={start === 0 && end === points - 1}>缩小</button>
          <button type="button" onClick={reset} disabled={start === 0 && end === points - 1}>复位</button>
          {pinned !== null && <button type="button" onClick={() => setPinned(null)}>取消游标</button>}
        </div>
        <div
          className="wave-plot"
          ref={wrapRef}
          tabIndex={0}
          role="group"
          aria-roledescription="波形图"
          aria-label={`故障录波波形，${lanes.length} 个通道，第 ${start - trigger} 到 ${end - trigger} 点；方向键移动游标，加减号缩放，0 复位`}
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
              {ticks.map((rel) => (
                <line key={`g${rel}`} className="wave-grid" x1={xOf(rel + trigger)} x2={xOf(rel + trigger)} y1={TOP} y2={plotBottom} />
              ))}
              {lanes.map((lane) => {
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
                      {channel.unit ? ` (${channel.unit})` : ''}
                    </text>
                    {channel.kind === 'analog' ? (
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
                    const { channel, top, height: laneHeight, low, high } = lane
                    const inset = channel.kind === 'digital' ? 4 : 2
                    const y = top + inset + (1 - (channel.samples[cursor] - low) / (high - low)) * (laneHeight - inset * 2)
                    return <circle key={channel.index} cx={xOf(cursor)} cy={y} r={3} fill={colorOf(channel)} />
                  })}
                </g>
              )}
              <g className="wave-axis">
                <line x1={GUTTER_LEFT} x2={GUTTER_LEFT + plotWidth} y1={plotBottom + 1} y2={plotBottom + 1} />
                {ticks.map((rel) => (
                  <text key={`t${rel}`} x={xOf(rel + trigger)} y={plotBottom + 13} textAnchor="middle">{rel}</text>
                ))}
              </g>
            </svg>
          )}
        </div>
      </div>
    </div>
  )
}
