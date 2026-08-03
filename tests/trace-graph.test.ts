import { describe, expect, test } from 'vitest'
import type { TraceNode } from '../src/lib/trace'
import { traceGraphModel } from '../src/lib/traceGraph'

describe('graphical signal trace model', () => {
  test('assigns each parent expression to its outgoing dependency edges', () => {
    const leaf: TraceNode = { name: 'P_Limit', kind: 'param', children: [] }
    const middle: TraceNode = {
      name: 'D_Middle',
      kind: 'derived',
      expression: 'P_GetLimit() > 1',
      children: [leaf],
    }
    const root: TraceNode = {
      name: 'A_Test',
      kind: 'alarm',
      expression: 'D_GetMiddle()',
      children: [middle],
    }

    const graph = traceGraphModel(root)
    expect(graph.viaExpression).toBeUndefined()
    expect(graph.children[0].viaExpression).toBe(root.expression)
    expect(graph.children[0].children[0].viaExpression).toBe(middle.expression)
  })
})
