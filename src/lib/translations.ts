import type { Channel } from '../types'
import { SCADA_TRANSLATIONS, type ScadaTranslationEntry } from '../data/scadaTranslations'
export { normalizeSearchText } from './searchNormalization'

const SCADA_BY_NORMALIZED_NAME = new Map(
  Object.entries(SCADA_TRANSLATIONS).map(([name, entry]) => [name.toUpperCase(), entry]),
)

export function scadaTranslation(name: string | undefined): ScadaTranslationEntry | undefined {
  return name ? SCADA_BY_NORMALIZED_NAME.get(name.toUpperCase()) : undefined
}

export function scadaChannelZh(channel: Channel | string): string {
  const name = typeof channel === 'string' ? channel : channel.Name
  return scadaTranslation(name)?.zh ?? ''
}

export function scadaChannelAliases(channel: Channel | string): readonly string[] {
  const name = typeof channel === 'string' ? channel : channel.Name
  return scadaTranslation(name)?.aliases ?? []
}

export function channelAliasText(channel: Channel): string {
  return scadaChannelAliases(channel).join('\n')
}
