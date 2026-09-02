export type ObserverProfileId =
  | 'longyuan-gen3-v231'
  | 'longyuan-retrofit-v241'
  | 'longyuan-new-v320'

export interface ObserverProfileCatalogEntry {
  id: ObserverProfileId
  label: string
  observerVersion: string
  equipment: string
  manual: string
  manualSource: string
  deviceIds: readonly string[]
}

export const OBSERVER_PROFILE_CATALOG: readonly ObserverProfileCatalogEntry[] = [
  {
    id: 'longyuan-gen3-v231',
    label: '龙源三代 2.0MW',
    observerVersion: 'Observer V2.3.1 b（三期）',
    equipment: '龙源第三代 2.0MW 变流器',
    manual: '龙源-国电龙源电气2.0MW变流器故障排查手册V1.0',
    manualSource: '变频器/龙源-国电龙源电气2.0MW变流器故障排查手册V1.0.pdf',
    deviceIds: ['afe_v2.0', 'inu_v2.0'],
  },
  {
    id: 'longyuan-retrofit-v241',
    label: '龙源二代技改 2.1MW',
    observerVersion: 'Observer V2.4.1（二期）',
    equipment: '龙源改造后 2.1MW 双馈变流器',
    manual: '龙源-2.1MW双馈变流器改造后故障排查手册',
    manualSource: '变频器/龙源-2.1MW双馈变流器改造后故障排查手册.pdf',
    deviceIds: ['afe_v2.0', 'inu_v2.0'],
  },
  {
    id: 'longyuan-new-v320',
    label: '龙源新变频器 1.5/2.0MW',
    observerVersion: 'Observer20 V2.1 Sishui',
    equipment: '国能龙源 1.5MW/2.0MW 新变频器',
    manual: '国能龙源电气1.5MW-2.0MW变流器故障排查手册V3.0',
    manualSource: '变频器/国能龙源电气1.5MW-2.0MW变流器故障排查手册V3.0.pdf',
    deviceIds: ['afe_v3.20', 'inu_v3.20'],
  },
]

const byId = new Map(OBSERVER_PROFILE_CATALOG.map((profile) => [profile.id, profile]))

export function getObserverProfileCatalogEntry(
  id: ObserverProfileId | undefined,
): ObserverProfileCatalogEntry | undefined {
  return id ? byId.get(id) : undefined
}

/** V3.20 只对应一套现场档案；V2.0 同时存在两套，不能仅凭文件头猜代次。 */
export function automaticObserverProfileId(deviceId: string): ObserverProfileId | undefined {
  return /^(afe|inu)_v3\.20$/i.test(deviceId) ? 'longyuan-new-v320' : undefined
}

export function isObserverProfileId(value: string | undefined): value is ObserverProfileId {
  return Boolean(value && byId.has(value as ObserverProfileId))
}
