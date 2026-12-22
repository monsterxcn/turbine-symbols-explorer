import type { SymbolsDoc } from '../types'
import { channelKind, channelRouteSegments } from './channelTypes'
import { hrefFor, type Route } from './router'

/**
 * 表达式与自由文本中的通道引用解析（唯一实现）：
 * 通道名形如 `X_Yyy`；表达式里读写写作 `X_GetYyy()` / `X_SetYyy(...)`。
 */

/** 通道引用候选（不含全局标志的源码，供组合其他正则） */
export const CHANNEL_TOKEN_SOURCE = String.raw`\b[A-Z]{1,3}_[A-Za-z0-9_]+`

const CHANNEL_TOKEN_RE = new RegExp(CHANNEL_TOKEN_SOURCE, 'g')
const PREFIX_RE = /^[A-Z]+$/

/**
 * 候选词 → 真实通道名；无法定位时返回 null。
 * 先按原样匹配（如真实存在的 `UC_SetPitch1`），再去掉 Get/Set 前缀（`P_GetFoo` → `P_Foo`）。
 */
export function resolveChannelRef(token: string, doc: SymbolsDoc): string | null {
  if (doc.channelIndex.has(token)) return token
  // 前缀后紧跟 Get/Set 且其后仍有字符（可为数字，如 D_Get10sAverageWindSpeed）
  const underscore = token.indexOf('_')
  if (underscore < 1 || underscore > 3 || !PREFIX_RE.test(token.slice(0, underscore))) return null
  const accessor = token.slice(underscore + 1, underscore + 4)
  if ((accessor !== 'Get' && accessor !== 'Set') || token.length <= underscore + 4) return null
  const stripped = token.slice(0, underscore + 1) + token.slice(underscore + 4)
  return doc.channelIndex.has(stripped) ? stripped : null
}

/** 提取文本中引用到的全部通道（去重、保持首次出现顺序） */
export function extractRefs(text: string | undefined, doc: SymbolsDoc): string[] {
  if (!text) return []
  const found = new Set<string>()
  // 同步循环复用模块级正则（exec 比 matchAll 迭代器更轻，溯源/影响图会对全部表达式反复调用）
  CHANNEL_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = CHANNEL_TOKEN_RE.exec(text))) {
    const name = resolveChannelRef(match[0], doc)
    if (name) found.add(name)
  }
  return [...found]
}

export type StateConstIndex = Map<string, { machine: string; state: string }>

const STATE_CONST_CACHE = new WeakMap<SymbolsDoc, StateConstIndex>()

/** 状态常量（如 PitchSystemPowerUp）→ {machine, state}，按文档缓存 */
export function stateConstIndex(doc: SymbolsDoc): StateConstIndex {
  let index = STATE_CONST_CACHE.get(doc)
  if (!index) {
    index = new Map()
    for (const [machine, states] of doc.stateIndex) {
      for (const name of states.keys()) index.set(`${machine}${name}`, { machine, state: name })
    }
    STATE_CONST_CACHE.set(doc, index)
  }
  return index
}

/** 通道详情路由：报警进报警逻辑页对应分类，其余进参数变量页 */
export function channelRoute(name: string, doc: SymbolsDoc): [Route['page'], ...string[]] {
  if (channelKind(name) === 'alarm') {
    return ['alarms', doc.channelIndex.get(name)?.AlarmCategory || '未分类', name]
  }
  return ['params', ...channelRouteSegments(name)]
}

export function channelHref(name: string, doc: SymbolsDoc): string {
  const [page, ...segs] = channelRoute(name, doc)
  return hrefFor(page, ...segs)
}
