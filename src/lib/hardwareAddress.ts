interface HardwareModule {
  address: string
  drawing: string
  model: string
}

interface HardwareVersionConfig {
  version: string
  modules: HardwareModule[]
}

export interface HardwareAddressInfo {
  programAddress: string
  wiringAddress?: string
  drawing?: string
  model?: string
  port?: string
}

const COMMON_MODULES: HardwareModule[] = [
  { address: 'CAN/PCS', drawing: '11T5', model: 'CM202' },
  { address: 'CAN/IPR', drawing: '11T5', model: 'CM202' },
  { address: 'MIO/6', drawing: '11T6', model: 'DIO232' },
  { address: 'MIO/7', drawing: '11T7', model: 'PTAI216' },
  { address: 'CAN/PITCH', drawing: '300K1', model: 'CM202' },
  { address: 'MIO/19', drawing: '300K2', model: 'ISI222' },
  { address: 'MIO/21', drawing: '300K3', model: 'DIO280' },
  { address: 'MIO/23', drawing: '300K5', model: 'DIO248' },
  { address: 'MIO/24', drawing: '300K7', model: 'AIO288' },
  { address: 'MIO/25', drawing: '300K8', model: 'PTAI216' },
  { address: 'MIO/26', drawing: '301K1', model: 'PTAI216' },
]

const CONFIGS: HardwareVersionConfig[] = [
  {
    version: 'V2.0_121H_Hd1_Bn_1502_003_003_211020_LJQH(TF)_20220805_XNDQ_LJQH_8024',
    modules: COMMON_MODULES,
  },
  {
    version: 'V20.5_A_2.0_121_Bn_20250319_SSXZD_8277',
    modules: COMMON_MODULES,
  },
  {
    version: 'V20.1_A_2.0_115_Bn_20241212_SSBZZ_821E',
    modules: COMMON_MODULES,
  },
  {
    version: 'V20.1_A_2.0_103_Bn_20230730_SS_81AA',
    modules: COMMON_MODULES.map((module) =>
      module.address === 'CAN/PCS' || module.address === 'CAN/IPR' || module.address === 'CAN/PITCH'
        ? { ...module, model: 'DPM200' }
        : module,
    ),
  },
]

function normalize(value: string): string {
  return value.trim().toUpperCase()
}

function findConfig(version: string): HardwareVersionConfig | undefined {
  const normalizedVersion = normalize(version)
  return CONFIGS.find((config) => normalize(config.version) === normalizedVersion)
}

function splitAddress(address: string): { moduleAddress: string; suffix: string } | null {
  const trimmed = address.trim()
  const mio = /^(MIO\/\d+)(?:\/(.+))?$/i.exec(trimmed)
  if (mio) return { moduleAddress: mio[1], suffix: mio[2] || '' }

  const can = /^(CAN\/(PCS|IPR|PITCH))(?:\/(.+))?$/i.exec(trimmed)
  if (can) return { moduleAddress: can[1], suffix: can[3] || '' }
  return null
}

function canPort(moduleAddress: string, suffix: string): string {
  const bus = normalize(moduleAddress)
  if (bus === 'CAN/PCS') return `CAN1${suffix ? `.${suffix}` : ''}`
  if (bus === 'CAN/IPR') return `CAN2${suffix ? `.${suffix}` : ''}`
  return `CAN${suffix ? `.${suffix}` : ''}`
}

export function hardwareAddressInfo(address: string | undefined, version: string): HardwareAddressInfo | null {
  if (!address?.trim()) return null
  const programAddress = address.trim()
  const config = findConfig(version)
  const split = splitAddress(programAddress)
  if (!config || !split) return { programAddress }

  const module = config.modules.find((candidate) => normalize(candidate.address) === normalize(split.moduleAddress))
  if (!module) return { programAddress }

  const port = normalize(split.moduleAddress).startsWith('CAN/')
    ? canPort(split.moduleAddress, split.suffix)
    : split.suffix
  if (!port) return { programAddress }

  return {
    programAddress,
    wiringAddress: `${module.drawing}(${module.model}):${port}`,
    drawing: module.drawing,
    model: module.model,
    port,
  }
}
