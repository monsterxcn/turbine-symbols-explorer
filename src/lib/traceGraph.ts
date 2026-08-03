import type { ImpactNode, TraceNode } from './trace'

/**
 * 上游链路的表达式属于父节点：父节点用自己的表达式计算，并引用其子节点。
 * 下游影响路径则由子节点携带表达式，因此这里显式转换边语义。
 */
export function traceGraphModel(node: TraceNode, viaExpression?: string): ImpactNode {
  return {
    name: node.name,
    kind: node.kind,
    channel: node.channel,
    viaExpression,
    companionInputs: [],
    children: node.children.map((child) => traceGraphModel(child, node.expression)),
    cycle: node.cycle,
    truncated: node.truncated,
  }
}
