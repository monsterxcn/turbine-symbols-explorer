import type { SymbolsDoc } from '../types'
import { channelRouteSegments } from './channels'
import { goto } from './router'
import { channelKind } from './trace'

/** 跳转到通道所属的报警或参数详情页。 */
export function gotoChannel(name: string, doc: SymbolsDoc) {
  if (channelKind(name) === 'alarm') {
    const category = doc.channelIndex.get(name)?.AlarmCategory || '未分类'
    goto('alarms', category, name)
  } else {
    goto('params', ...channelRouteSegments(name))
  }
}
