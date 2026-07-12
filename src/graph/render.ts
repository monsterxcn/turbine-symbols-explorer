import type { GraphSim } from './sim'
import type { GEdge, GNode } from './model'

export interface Palette {
  bg: string
  ink: string
  inkSoft: string
  surface: string
  outline: string
  accent: string
}

/** 背景尘埃粒子（canvas-nest 风格的氛围层） */
interface Dust {
  x: number
  y: number
  vx: number
  vy: number
}

export class GraphRenderer {
  private dust: Dust[] = []
  private w = 0
  private h = 0
  private reducedMotion =
    typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

  resize(w: number, h: number) {
    this.w = w
    this.h = h
    const count = this.reducedMotion ? 0 : Math.min(70, Math.round((w * h) / 16000))
    while (this.dust.length < count) {
      this.dust.push({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * 14,
        vy: (Math.random() - 0.5) * 14,
      })
    }
    this.dust.length = count
  }

  draw(ctx: CanvasRenderingContext2D, sim: GraphSim, pal: Palette, dt: number) {
    const { nodes, edges } = sim.data
    ctx.clearRect(0, 0, this.w, this.h)

    this.drawDust(ctx, pal, sim, dt)

    // 相机变换：节点/边使用世界坐标绘制
    ctx.save()
    ctx.translate(-sim.camX, -sim.camY)

    const lockedIdx = sim.mode === 'locked' ? sim.lockedIdx : -1
    const hoverIdx = sim.mode === 'free' ? sim.hoverIdx : -1
    const hoverNbrs = hoverIdx >= 0 ? sim.neighborsOf(hoverIdx) : null

    // ---- 边 ----
    for (const e of edges) {
      const a = nodes[e.s]
      const b = nodes[e.t]
      const touchesLocked = lockedIdx >= 0 && (e.s === lockedIdx || e.t === lockedIdx)
      const touchesHover =
        hoverIdx >= 0 &&
        (e.s === hoverIdx ||
          e.t === hoverIdx)
      let alpha = 0.22
      let width = 1
      let color = pal.inkSoft
      if (touchesLocked || touchesHover) {
        alpha = 0.85
        width = 1.6
        // 统一用对端节点颜色
        color = nodes[e.s === (touchesLocked ? lockedIdx : hoverIdx) ? e.t : e.s].color
      } else if (lockedIdx >= 0 || (hoverIdx >= 0 && hoverNbrs)) {
        alpha = 0.05
      }
      // 关联度淡出
      const dimFactor = 1 - Math.max(a.dim, b.dim) * 0.8
      ctx.globalAlpha = alpha * dimFactor
      ctx.strokeStyle = color
      ctx.fillStyle = color
      ctx.lineWidth = width
      if (e.selfLoop) this.drawSelfLoop(ctx, a)
      else this.drawArrow(ctx, a, b, e)
    }
    ctx.globalAlpha = 1

    // ---- 锁定模式下的转换条件标签 ----
    if (lockedIdx >= 0) {
      for (const e of edges) {
        if (e.s !== lockedIdx && e.t !== lockedIdx) continue
        const a = nodes[e.s]
        const b = nodes[e.t]
        this.drawConditionLabel(ctx, pal, a, b, e)
      }
    }

    // ---- 节点（按强调度排序，突出的最后画；视口外的跳过） ----
    const margin = 90
    const vx0 = sim.camX - margin
    const vy0 = sim.camY - margin
    const vx1 = sim.camX + this.w + margin
    const vy1 = sim.camY + this.h + margin
    const order = [...nodes].sort((x, y) => x.emphasis - y.emphasis)
    for (const n of order) {
      if (n.x < vx0 || n.x > vx1 || n.y < vy0 || n.y > vy1) continue
      this.drawNode(ctx, pal, n, sim)
    }

    ctx.restore()
  }

  private drawDust(ctx: CanvasRenderingContext2D, pal: Palette, sim: GraphSim, dt: number) {
    if (this.dust.length === 0) return
    const linkDist = 92
    ctx.lineWidth = 1
    for (const p of this.dust) {
      p.x += p.vx * dt
      p.y += p.vy * dt
      if (p.x < 0 || p.x > this.w) p.vx *= -1
      if (p.y < 0 || p.y > this.h) p.vy *= -1
      p.x = Math.max(0, Math.min(this.w, p.x))
      p.y = Math.max(0, Math.min(this.h, p.y))
    }
    ctx.fillStyle = pal.inkSoft
    for (const p of this.dust) {
      ctx.globalAlpha = 0.16
      ctx.fillRect(p.x - 0.7, p.y - 0.7, 1.4, 1.4)
    }
    ctx.strokeStyle = pal.inkSoft
    for (let i = 0; i < this.dust.length; i++) {
      for (let j = i + 1; j < this.dust.length; j++) {
        const a = this.dust[i]
        const b = this.dust[j]
        const d = Math.hypot(a.x - b.x, a.y - b.y)
        if (d > linkDist) continue
        ctx.globalAlpha = (1 - d / linkDist) * 0.07
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
      }
      // 与指针连线（canvas-nest 的标志性效果）；尘埃层在视口空间，指针需换算
      const a = this.dust[i]
      const pvx = sim.px - sim.camX
      const pvy = sim.py - sim.camY
      const dp = Math.hypot(a.x - pvx, a.y - pvy)
      if (dp < 130) {
        ctx.globalAlpha = (1 - dp / 130) * 0.12
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(pvx, pvy)
        ctx.stroke()
      }
    }
    ctx.globalAlpha = 1
  }

  /** 曲线 + 箭头（bend>0 时为双向对错开的弧线） */
  private drawArrow(ctx: CanvasRenderingContext2D, a: GNode, b: GNode, e: GEdge) {
    const dx = b.x - a.x
    const dy = b.y - a.y
    const d = Math.hypot(dx, dy)
    if (d < a.r + b.r + 6) return
    const ux = dx / d
    const uy = dy / d
    // 法向偏移的控制点
    const mx = (a.x + b.x) / 2 - uy * e.bend
    const my = (a.y + b.y) / 2 + ux * e.bend
    // 起终点缩进到节点边缘
    const sx = a.x + ux * (a.r + 2)
    const sy = a.y + uy * (a.r + 2)
    // 终点方向沿曲线切线（二次贝塞尔 t=1 切线 = P2-P1control）
    let tx = b.x - mx
    let ty = b.y - my
    const td = Math.hypot(tx, ty) || 1
    tx /= td
    ty /= td
    const ex = b.x - tx * (b.r + 4)
    const ey = b.y - ty * (b.r + 4)
    ctx.beginPath()
    ctx.moveTo(sx, sy)
    ctx.quadraticCurveTo(mx, my, ex, ey)
    ctx.stroke()
    // 箭头
    const s = 5.5
    ctx.beginPath()
    ctx.moveTo(ex, ey)
    ctx.lineTo(ex - tx * s * 1.9 - ty * s, ey - ty * s * 1.9 + tx * s)
    ctx.lineTo(ex - tx * s * 1.9 + ty * s, ey - ty * s * 1.9 - tx * s)
    ctx.closePath()
    ctx.fill()
  }

  private drawSelfLoop(ctx: CanvasRenderingContext2D, n: GNode) {
    const r = 11
    ctx.beginPath()
    ctx.arc(n.x + n.r + r * 0.6, n.y - n.r - r * 0.6, r, Math.PI * 0.6, Math.PI * 0.48 + Math.PI * 2)
    ctx.stroke()
  }

  /** 转换条件标签（锁定模式，画在曲线中点） */
  private drawConditionLabel(
    ctx: CanvasRenderingContext2D,
    pal: Palette,
    a: GNode,
    b: GNode,
    e: GEdge,
  ) {
    const raw = e.condition.replace(/\s+/g, ' ').trim()
    if (!raw) return
    const text = raw.length > 46 ? `${raw.slice(0, 44)}…` : raw
    let lx: number
    let ly: number
    if (e.selfLoop) {
      lx = a.x + a.r + 26
      ly = a.y - a.r - 18
    } else {
      const dx = b.x - a.x
      const dy = b.y - a.y
      const d = Math.hypot(dx, dy) || 1
      // 二次贝塞尔 t=0.5 点
      const mx = (a.x + b.x) / 2 - (dy / d) * e.bend
      const my = (a.y + b.y) / 2 + (dx / d) * e.bend
      lx = (a.x + b.x + 2 * mx) / 4
      ly = (a.y + b.y + 2 * my) / 4
    }
    const dim = Math.max(a.dim, b.dim)
    if (dim > 0.45) return
    ctx.font =
      '10px ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", monospace'
    const wText = ctx.measureText(text).width
    const padX = 6
    const boxW = wText + padX * 2
    const boxH = 17
    ctx.globalAlpha = 0.94
    ctx.fillStyle = pal.surface
    ctx.strokeStyle = pal.outline
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.roundRect(lx - boxW / 2, ly - boxH / 2, boxW, boxH, 8)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = pal.ink
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.globalAlpha = 0.9
    ctx.fillText(text, lx, ly + 0.5)
    ctx.globalAlpha = 1
  }

  private drawNode(ctx: CanvasRenderingContext2D, pal: Palette, n: GNode, sim: GraphSim) {
    const emph = n.emphasis
    const alpha = 1 - n.dim * 0.72
    const r = n.r * (1 + emph * 0.5)

    // 光晕
    if (emph > 0.05) {
      const g = ctx.createRadialGradient(n.x, n.y, r * 0.4, n.x, n.y, r * 5)
      g.addColorStop(0, `${n.color}55`)
      g.addColorStop(1, `${n.color}00`)
      ctx.globalAlpha = emph * 0.9
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(n.x, n.y, r * 5, 0, Math.PI * 2)
      ctx.fill()
    }

    ctx.globalAlpha = alpha
    ctx.fillStyle = n.color
    ctx.beginPath()
    if (n.isUniversal) {
      // 通配状态画为菱形
      ctx.moveTo(n.x, n.y - r - 1.5)
      ctx.lineTo(n.x + r + 1.5, n.y)
      ctx.lineTo(n.x, n.y + r + 1.5)
      ctx.lineTo(n.x - r - 1.5, n.y)
      ctx.closePath()
    } else {
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2)
    }
    ctx.fill()
    if (emph > 0.4) {
      ctx.strokeStyle = pal.bg
      ctx.lineWidth = 1.6
      ctx.stroke()
    }

    // ---- 标签 ----
    const lockedCenter = sim.mode === 'locked' && sim.lockedIdx === n.idx
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    // 淡出的外围节点标签加速隐去，避免锁定模式下文字堆叠
    const baseAlpha = (0.52 + emph * 0.48) * alpha * Math.max(0, 1 - n.dim * 1.15)
    if (baseAlpha < 0.03) {
      ctx.globalAlpha = 1
      return
    }
    const fontPx = lockedCenter ? 13 : 10 + emph * 2
    const y0 = n.y + r + 4

    if ((n.zh && emph > 0.35) || lockedCenter) {
      // 中文为主 + 英文为辅
      ctx.font = `600 ${fontPx + 1}px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`
      ctx.fillStyle = pal.ink
      ctx.globalAlpha = baseAlpha
      const zhText = n.zh || n.id
      ctx.fillText(zhText, n.x, y0)
      if (n.zh) {
        ctx.font = `${fontPx - 1.5}px ui-monospace, Menlo, Consolas, monospace`
        ctx.globalAlpha = baseAlpha * 0.78
        ctx.fillText(n.id, n.x, y0 + fontPx + 3.5)
      }
    } else {
      ctx.font = `${fontPx}px ui-monospace, Menlo, Consolas, monospace`
      ctx.fillStyle = pal.ink
      ctx.globalAlpha = baseAlpha * 0.88
      ctx.fillText(n.id, n.x, y0)
    }
    ctx.globalAlpha = 1
  }
}
