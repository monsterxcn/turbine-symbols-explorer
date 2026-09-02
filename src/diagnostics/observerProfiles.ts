import serializedProfiles from '../data/observerProfiles.json'
import type { ObserverDeviceDefinition, ObserverVariableDefinition } from './observer'
import {
  automaticObserverProfileId,
  getObserverProfileCatalogEntry,
  type ObserverProfileCatalogEntry,
  type ObserverProfileId,
} from './observerProfileCatalog'

interface SerializedDefinition {
  id: string
  fileName: string
  cycleMicroseconds?: number
  sha256: string
  variables: ObserverVariableDefinition[]
}

interface SerializedProfile extends ObserverProfileCatalogEntry {
  definitions: SerializedDefinition[]
}

export interface ObserverProfile extends ObserverProfileCatalogEntry {
  definitions: ReadonlyMap<string, ObserverDeviceDefinition>
  definitionHashes: ReadonlyMap<string, string>
}

function restoreDefinition(profileId: ObserverProfileId, source: SerializedDefinition): ObserverDeviceDefinition {
  const definitionsByAddress = new Map<number, ObserverVariableDefinition[]>()
  for (const variable of source.variables) {
    definitionsByAddress.set(variable.address, [...(definitionsByAddress.get(variable.address) ?? []), variable])
  }
  const byAddress = new Map<number, ObserverVariableDefinition>()
  for (const [address, candidates] of definitionsByAddress) {
    const words = candidates.filter((candidate) => candidate.type !== 'bit')
    const canonical = words.length === 1 ? words[0] : words.length === 0 && candidates.length === 1 ? candidates[0] : undefined
    if (canonical) byAddress.set(address, canonical)
  }
  return {
    id: source.id,
    fileName: `内置档案/${profileId}/devices/${source.fileName}`,
    cycleMicroseconds: source.cycleMicroseconds,
    variables: source.variables,
    definitionsByAddress,
    byAddress,
  }
}

const profiles = (serializedProfiles as unknown as SerializedProfile[]).map((source): ObserverProfile => {
  const id = source.id as ObserverProfileId
  const catalog = getObserverProfileCatalogEntry(id)
  if (!catalog) throw new Error(`未知 Observer 内置档案：${source.id}`)
  return {
    ...catalog,
    definitions: new Map(source.definitions.map((definition) => [definition.id, restoreDefinition(id, definition)])),
    definitionHashes: new Map(source.definitions.map((definition) => [definition.id, definition.sha256])),
  }
})

const byId = new Map(profiles.map((profile) => [profile.id, profile]))

export function getObserverProfile(id: ObserverProfileId | undefined): ObserverProfile | undefined {
  return id ? byId.get(id) : undefined
}

export function resolveObserverProfile(
  requestedId: ObserverProfileId | undefined,
  deviceId: string,
): { profile?: ObserverProfile; automatic: boolean; reason?: string } {
  const resolvedId = requestedId ?? automaticObserverProfileId(deviceId)
  if (!resolvedId) {
    return {
      automatic: false,
      reason: /^(afe|inu)_v2\.0$/i.test(deviceId)
        ? '录波文件头只能识别 V2.0，无法区分龙源三代 V2.3.1b 与二代技改 V2.4.1；请选择现场变频器档案。'
        : `没有与设备 ID ${deviceId} 对应的内置 Observer 档案。`,
    }
  }
  const profile = getObserverProfile(resolvedId)
  if (!profile?.definitions.has(deviceId)) {
    return {
      automatic: false,
      reason: `所选“${profile?.label ?? resolvedId}”档案不包含 ${deviceId}，已拒绝跨代换算。`,
    }
  }
  return { profile, automatic: requestedId == null }
}
