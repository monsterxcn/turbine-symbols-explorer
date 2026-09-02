import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getObserverProfile, resolveObserverProfile } from '../src/diagnostics/observerProfiles'
import { OBSERVER_PROFILE_CATALOG } from '../src/diagnostics/observerProfileCatalog'
import { parseObserverFault } from '../src/diagnostics/observer'

describe('内置 Observer 现场档案', () => {
  it('包含三套现场档案及六份完整设备定义', () => {
    expect(OBSERVER_PROFILE_CATALOG).toHaveLength(3)
    expect(getObserverProfile('longyuan-gen3-v231')?.definitions.size).toBe(2)
    expect(getObserverProfile('longyuan-retrofit-v241')?.definitions.size).toBe(2)
    expect(getObserverProfile('longyuan-new-v320')?.definitions.size).toBe(2)
  })

  it('V3.20 可按文件头自动选择，新旧 V2.0 必须人工选择', () => {
    expect(resolveObserverProfile(undefined, 'inu_v3.20')).toMatchObject({
      automatic: true,
      profile: { id: 'longyuan-new-v320' },
    })
    expect(resolveObserverProfile(undefined, 'inu_v2.0')).toMatchObject({ automatic: false })
    expect(resolveObserverProfile(undefined, 'inu_v2.0').reason).toContain('无法区分')
  })

  it('V2.3.1b 与 V2.4.1 保留真实 Q 位和变量名差异', () => {
    const gen3 = getObserverProfile('longyuan-gen3-v231')!.definitions.get('inu_v2.0')!
    const retrofit = getObserverProfile('longyuan-retrofit-v241')!.definitions.get('inu_v2.0')!
    expect(gen3.byAddress.get(0x1066)).toMatchObject({ name: 'mpr_udclock', qbit: 3, unit: 'V' })
    expect(retrofit.byAddress.get(0x1066)).toMatchObject({ name: 'mpr_iblock_mask', qbit: 2, unit: 'A' })
    expect(gen3.byAddress.get(0x1066)?.name).not.toBe(retrofit.byAddress.get(0x1066)?.name)
  })

  it('选择档案后设备 ID 不匹配会明确拒绝跨代换算', () => {
    const result = resolveObserverProfile('longyuan-new-v320', 'inu_v2.0')
    expect(result.profile).toBeUndefined()
    expect(result.reason).toContain('不包含 inu_v2.0')
  })

  it.runIf(existsSync('E:/Monstx/Desktop/故障数据/BZ21 2 2025-09-20 21#45#27 0x0081.flt'))('不上传 .dev 也能用内置档案解析真实 V2 录波', () => {
    const profile = getObserverProfile('longyuan-retrofit-v241')!
    const record = parseObserverFault(
      readFileSync('E:/Monstx/Desktop/故障数据/BZ21 2 2025-09-20 21#45#27 0x0081.flt'),
      'BZ21.flt',
      profile.definitions.get('inu_v2.0'),
    )
    expect(record.observerProfileId).toBeUndefined()
    expect(record.channels.every((channel) => channel.definition)).toBe(true)
    expect(record.channels[0]?.definition?.name).toBe('mpr_ugab')
  })
})
