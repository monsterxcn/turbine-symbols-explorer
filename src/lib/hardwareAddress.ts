interface HardwareModule {
  address: string
  drawing: string
  model: string
  port?: string
  wrapSuffix?: boolean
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
  { address: 'CAN/PCS', drawing: '11T5', model: 'CM202', port: 'CAN1' },
  { address: 'CAN/IPR', drawing: '11T5', model: 'CM202', port: 'CAN2' },
  { address: 'MIO/6', drawing: '11T6', model: 'DIO232' },
  { address: 'MIO/7', drawing: '11T7', model: 'PTAI216' },
  { address: 'CAN/PITCH', drawing: '300K1', model: 'CM202', port: 'CAN1' },
  { address: 'MIO/19', drawing: '300K2', model: 'ISI222' },
  { address: 'MIO/21', drawing: '300K3', model: 'DIO280' },
  { address: 'MIO/23', drawing: '300K5', model: 'DIO248' },
  { address: 'MIO/24', drawing: '300K7', model: 'AIO288' },
  { address: 'MIO/25', drawing: '300K8', model: 'PTAI216' },
  { address: 'MIO/26', drawing: '301K1', model: 'PTAI216' },
]

const VERSION_103 = 'V20.1_A_2.0_103_Bn_20230730_SS_81AA'

const MODULES_103: HardwareModule[] = [
  ...COMMON_MODULES.filter((module) => !normalize(module.address).startsWith('CAN/')),
  { address: 'MIO/8', drawing: '11T2', model: 'MPC240', port: 'COM2', wrapSuffix: true },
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
    version: VERSION_103,
    modules: MODULES_103,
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

function modulePort(module: HardwareModule, suffix: string): string {
  if (!module.port) return suffix
  if (!suffix) return module.port
  return `${module.port}.${module.wrapSuffix ? `(${suffix})` : suffix}`
}

function profibus103Info(programAddress: string): HardwareAddressInfo | null {
  const converter = /^PB\/Net1\/2\/(?:In|Out)\/([^/]+)\/(.+)$/i.exec(programAddress)
  if (converter) {
    const port = `PB_A.(${converter[1]}/${converter[2]})`
    return {
      programAddress,
      wiringAddress: `11T5(DPM200):${port}`,
      drawing: '11T5',
      model: 'DPM200',
      port,
    }
  }

  const pitch = /^PB\/Net2\/(51|52|53)\/(In|Out)\/([^/]+)\/(.+)$/i.exec(programAddress)
  if (!pitch) return null
  const axis = { '51': 'S1', '52': 'S2', '53': 'S3' }[pitch[1]]
  const direction = pitch[2].toLowerCase() === 'in' ? 'In' : 'Out'
  const port = `PB_A.(${axis}.${direction}.${pitch[3]}/${pitch[4]})`
  return {
    programAddress,
    wiringAddress: `300K1(DPM200):${port}`,
    drawing: '300K1',
    model: 'DPM200',
    port,
  }
}

export function hardwareAddressInfo(address: string | undefined, version: string): HardwareAddressInfo | null {
  if (!address?.trim()) return null
  const programAddress = address.trim()
  const config = findConfig(version)
  if (normalize(version) === normalize(VERSION_103)) {
    const profibus = profibus103Info(programAddress)
    if (profibus) return profibus
  }
  const split = splitAddress(programAddress)
  if (!config || !split) return { programAddress }

  const module = config.modules.find((candidate) => normalize(candidate.address) === normalize(split.moduleAddress))
  if (!module) return { programAddress }

  const port = modulePort(module, split.suffix)
  if (!port) return { programAddress }

  return {
    programAddress,
    wiringAddress: `${module.drawing}(${module.model}):${port}`,
    drawing: module.drawing,
    model: module.model,
    port,
  }
}
