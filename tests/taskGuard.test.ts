import { describe, expect, it } from 'vitest'
import { completeDiagnosticTask, invalidateDiagnosticTask, isCurrentDiagnosticTask } from '../src/diagnostics/taskGuard'

describe('解析任务取消竞态保护', () => {
  it('只有仍是当前且未取消的 controller 才能提交结果', () => {
    const first = new AbortController()
    const second = new AbortController()
    expect(isCurrentDiagnosticTask(first, first)).toBe(true)
    expect(isCurrentDiagnosticTask(first, second)).toBe(false)
    first.abort()
    expect(isCurrentDiagnosticTask(first, first)).toBe(false)
  })

  it('取消旧任务会清空旧身份但不会清空新任务', () => {
    const first = new AbortController()
    const second = new AbortController()
    const ref = { current: first }
    expect(invalidateDiagnosticTask(ref, first)).toBe(true)
    expect(first.signal.aborted).toBe(true)
    expect(ref.current).toBeUndefined()

    ref.current = second
    expect(invalidateDiagnosticTask(ref, first)).toBe(false)
    expect(second.signal.aborted).toBe(false)
    expect(ref.current).toBe(second)
  })

  it('提交结果前结束任务身份，已排队的取消动作不能再取消已完成工作', () => {
    const controller = new AbortController()
    const ref = { current: controller }
    expect(completeDiagnosticTask(ref, controller)).toBe(true)
    expect(ref.current).toBeUndefined()
    expect(controller.signal.aborted).toBe(false)

    expect(invalidateDiagnosticTask(ref, controller)).toBe(false)
    expect(completeDiagnosticTask(ref, controller)).toBe(false)
  })
})
