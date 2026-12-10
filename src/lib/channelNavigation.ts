import type { SymbolsDoc } from '../types'
import { channelRoute } from './channelRefs'
import { goto } from './router'

/** 跳转到通道所属的报警或参数详情页。 */
export function gotoChannel(name: string, doc: SymbolsDoc) {
  goto(...channelRoute(name, doc))
}
