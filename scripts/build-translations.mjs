import fs from 'node:fs/promises'
import path from 'node:path'
import { FileBlob, SpreadsheetFile } from '@oai/artifact-tool'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(?:[A-Za-z]:)/, (m) => m.slice(1))), '..')
const SOURCE_XLSX = path.join(ROOT, 'docs', 'SCADA.UNIT.xlsx')
const OUTPUT_DIR = path.join(ROOT, 'outputs', 'scada-translations')
const OUTPUT_XLSX = path.join(OUTPUT_DIR, 'SCADA.UNIT.corrected.xlsx')
const OUTPUT_TS = path.join(ROOT, 'src', 'data', 'scadaTranslations.ts')

const normalizeName = (value) => String(value ?? '').trim().toUpperCase()
const quote = (value) => JSON.stringify(String(value))

const COMMON_REPLACEMENTS = [
  [/变流器/g, '变频器'],
  [/桨叶([123])/g, '轴$1'],
  [/桨\s*([123])/g, '轴$1'],
  [/轴一/g, '轴1'], [/轴二/g, '轴2'], [/轴三/g, '轴3'],
  [/([123])\s+变桨/g, '$1变桨'],
  [/24v/g, '24V'], [/230v/g, '230V'], [/ups/gi, 'UPS'], [/Scada/g, 'SCADA'],
  [/Can/g, 'CAN'], [/Ccu/g, 'CCU'], [/ready/gi, '就绪'], [/ok/gi, '正常'],
  [/Filter/g, '滤波器'], [/Aux/g, '辅助'],
]

const EXACT_CORRECTIONS = new Map(Object.entries({
  CI_AllBladesAtFeather: '所有桨叶顺桨反馈',
  CI_ConverterErrorOk: '变频器故障输入',
  CI_GearboxInputShaftTemperature: '齿轮箱输入轴温度',
  CI_GearboxOutputShaftTemperature: '齿轮箱输出轴温度',
  CI_GridSideMainBreakerError: '网侧主断路器故障反馈',
  CI_HsShaftBrakePadWearErrorOk: '高速轴刹车片磨损故障输入',
  CI_IprAngleWyeVoltageL1L2: '电能质量模块L1-L2线电压相角',
  CI_IprAngleWyeVoltageL2L3: '电能质量模块L2-L3线电压相角',
  CI_IprAngleWyeVoltageL3L1: '电能质量模块L3-L1线电压相角',
  CI_IprAverageDeltaVoltage: '电能质量模块平均线电压',
  CI_IprCanState: '电能质量模块CAN状态',
  CI_IprCurrentLine1: '电能质量模块L1相电流',
  CI_IprCurrentLine2: '电能质量模块L2相电流',
  CI_IprCurrentLine3: '电能质量模块L3相电流',
  CI_IprFrequency: '电能质量模块频率',
  CI_IprOverPower: '电能质量模块过功率1触发',
  CI_IprOverPower2: '电能质量模块过功率2触发',
  CI_IprPositiveReactiveEnergy: '电能质量模块正向无功电量',
  CI_IprStatusVoltageCCW: '电能质量模块负相序状态',
  CI_IprStatusVoltageCW: '电能质量模块正相序状态',
  CI_IprUnderRun1: '电能质量模块1#线路欠电压触发',
  CI_IprUnderRun2: '电能质量模块2#线路欠电压触发',
  CI_IprVoltageAsymmetry: '电能质量模块电压不平衡1触发',
  CI_IprVoltageAsymmetry2: '电能质量模块电压不平衡2触发',
  CI_NacelleAutoKeySwitch: '机舱自动模式开关',
  CI_NacelleManualKeySwitch: '机舱维护模式开关',
  CI_NacellePitch230VSupplyOk: '机舱到变桨230V供电正常',
  CI_NacelleUpsBatteryOk: '机舱UPS电池正常',
  CI_NacelleUpsSupplyMode: '机舱UPS供电模式',
  CI_PcsAuxPowerError: '变频器辅助电源故障',
  CI_PcsChargeFault: '变频器充电故障',
  CI_PcsChargeFuseError: '变频器充电保险故障',
  CI_PcsCommIsuInu: '变频器网侧与机侧通讯故障',
  CI_PcsControlPowerFault: '变频器控制电源故障',
  CI_PcsControlPowerLoss: '变频器定子开关断开故障',
  CI_PCSCPU3Error: '变频器CPU3故障',
  CI_PcsErrorIInu: '机侧变频器电流故障',
  CI_PcsErrorIIsu: '网侧变频器电流故障',
  CI_PcsErrorInu: '机侧变频器故障',
  CI_PcsErrorIsu: '网侧变频器故障',
  CI_PcsErrorTInu: '机侧变频器温度故障',
  CI_PcsErrorTIsu: '网侧变频器温度故障',
  CI_PcsErrorUInu: '机侧变频器电压故障',
  CI_PcsErrorUIsu: '网侧变频器电压故障',
  CI_PcsErrorXInu: '机侧变频器其他故障',
  CI_PcsErrorXIsu: '网侧变频器其他故障',
  CI_PcsInuEarthFault: '机侧变频器接地故障',
  CI_PcsInuOtherFault: '机侧变频器其他故障',
  CI_PcsInuOverTemp: '机侧变频器过温故障',
  CI_PcsInuOverTempAlarm: '机侧变频器过温报警',
  CI_PcsInuStartFault: '机侧变频器启动故障',
  CI_PcsIsuDischargingFault: '网侧变频器放电故障',
  CI_PcsIsuOtherFault: '网侧变频器其他故障',
  CI_PcsIsuOverTemp: '网侧变频器过温故障',
  CI_PcsIsuOverTempAlarm: '网侧变频器过温报警',
  CI_PcsIsuStartFault: '网侧变频器启动故障',
  CI_PcsMainMcbFault: '变频器主断路器故障',
  CI_PcsMCB3ShortCurrContactError: '变频器MCB3短路接触器故障',
  CI_PcsNeedDecressTorque: '变频器降转矩请求',
  CI_PCSOffsetError: '变频器偏置故障',
  CI_PcsOverInstantCurrIsu: '网侧变频器瞬时过流',
  CI_PcsOverInstantCurrRotor: '机侧变频器转子瞬时过流',
  CI_PcsOverInstantCurrStator: '变频器定子瞬时过流',
  CI_PcsOverInstantLineVolt: '变频器瞬时线电压过高',
  CI_PcsOverLoadLvrt: '变频器低电压穿越过载',
  CI_PcsOverStatorVolt: '变频器定子过电压',
  CI_PcsOverTempInuIGBT: '机侧变频器IGBT过温',
  CI_PcsinverseLinePhase: '变频器线相序错误',
  CI_PcsInverseStatorPhase: '变频器定子相序错误',
  CI_SafetyChainPersonelLevelOk: '安全链人员级正常',
  CI_SafetyChainTurbineLevelOk: '安全链机组级正常',
  CI_SafetyChainYawLevelOk: '安全链偏航级正常',
  CI_YawBrakeWearSensorOk: '偏航刹车片磨损传感器正常',
  CI_YawError1: '偏航误差1',
  CI_YawError2: '偏航误差2',
  CO_AlpineTypeSensorHeaterOn1: '高原型传感器加热器1输出',
  CO_AlpineTypeSensorHeaterOn2: '高原型传感器加热器2输出',
  CO_GearboxLubricationOilPumpHi1: '齿轮箱高速润滑泵A输出',
  CO_GearboxLubricationOilPumpHi2: '齿轮箱高速润滑泵B输出',
  CO_GearboxLubricationOilPumpLo: '齿轮箱低速润滑泵输出',
  CO_HsShaftBrakeY1ValveAction: '高速轴刹车Y1阀动作',
  CO_HsShaftBrakeY2ValveAction: '高速轴刹车Y2阀动作',
  CO_PitchNotEfc: '变桨安全链非EFC信号',
  CO_PitchRateDemand1: '变桨轴1速度指令',
  CO_PitchRateDemand2: '变桨轴2速度指令',
  CO_PitchRateDemand3: '变桨轴3速度指令',
  CO_SsTripPlc: '安全链触发PLC',
  CO_TowerBaseLampReady: '塔底柜就绪灯',
  CO_YawPositionSetpointZero: '偏航校零',
  D_CurrentMeasuredPitchAngle123: '当前三支桨叶桨距角平均值',
  D_ManualStopStateOn: '手动停机状态',
  D_PowerProductionDoStateOn: '发电运行状态',
  D_ShortAverageWindDirectionCompassWrapp: '3s短时平均绝对风向',
  D_TotalEmergencyShutdowns: '紧急停机总次数',
  D_TotalFastShutdowns: '快速停机总次数',
  D_TotalGridLossShutdowns: '电网掉电停机总次数',
  D_TotalNormalShutdowns: '正常停机总次数',
  D_TotalTimeTurbineFaulted: '机组故障总时间',
  D_TotalYawShutdowns: '偏航停机总次数',
  D_WindSpeedCorrect1: '风速1修正值',
  D_WindSpeedCorrect2: '风速2修正值',
  S_ControllerState: '控制器状态',
  S_HighestActiveAlarm: '当前最高报警等级',
  S_HighestActiveAlarmId: '当前最高报警ID',
  S_PcsState: '变频器状态',
  S_PcsStateCounter: '变频器状态计时器',
  S_PitchRequestedState: '变桨请求状态',
  S_PitchSystemState: '变桨系统状态',
  S_YawBrakeState: '偏航刹车状态',
  S_YawBrakeStateCounter: '偏航刹车状态计时器',
  S_YawDriveRequest: '偏航驱动请求',
  S_YawDriveState: '偏航驱动状态',
  S_YawState: '偏航状态',
  UC_AlarmRecordTest: '报警记录测试',
  UC_ResetAlarmRecord: '复位报警记录',
  UC_ResetAlarms: '复位报警',
  UC_ScadaActivePowerSetpoint: 'SCADA有功功率设定',
  UC_ScadaReactivePowerSetpoint: 'SCADA无功功率设定',
  UC_ScadaShutdownRequest: 'SCADA停机指令',
}))

function baseCorrection(name, original) {
  let value = String(original ?? '').trim()
  for (const [pattern, replacement] of COMMON_REPLACEMENTS) value = value.replace(pattern, replacement)
  if (/PcsInu/i.test(name)) value = value.replace(/^变频器(?:转子侧)?/, '机侧变频器')
  if (/PcsIsu/i.test(name)) value = value.replace(/^(?:变频器网侧|网侧变频器网侧|变频器)/, '网侧变频器')
  return value
    .replace(/变桨轴([123])轴([123])位置反馈/g, '变桨轴$1桨叶$2位置反馈')
    .replace(/\s+/g, '')
    .replace(/1,2/g, '1和2')
    .replace(/1,3/g, '1和3')
    .replace(/2,3/g, '2和3')
}

function collectXmlNames(xmlText) {
  const names = []
  for (const match of xmlText.matchAll(/<Name>([^<]+)<\/Name>/g)) names.push(match[1].trim())
  return names
}

function resolveName(row, nameMap, allNames) {
  const direct = nameMap.get(normalizeName(row[0]))
  if (direct) return direct
  const note = nameMap.get(normalizeName(row[4]))
  if (note) return note
  const prefix = String(row[0] ?? '').trim()
  const matches = prefix ? allNames.filter((name) => name.toLowerCase().startsWith(prefix.toLowerCase())) : []
  return matches.length === 1 ? matches[0] : prefix
}

const workbook = await SpreadsheetFile.importXlsx(await FileBlob.load(SOURCE_XLSX))
const xmlFiles = (await fs.readdir(path.join(ROOT, 'public', 'data'))).filter((name) => name.endsWith('.xml'))
const allNames = []
for (const file of xmlFiles) allNames.push(...collectXmlNames(await fs.readFile(path.join(ROOT, 'public', 'data', file), 'utf8')))
const uniqueNames = [...new Set(allNames)]
const nameMap = new Map(uniqueNames.map((name) => [normalizeName(name), name]))

const translations = new Map()

function mergeTranslation(name, zh, aliases) {
  const previous = translations.get(name)
  translations.set(name, {
    zh: zh || previous?.zh || '',
    aliases: [...new Set([...(previous?.aliases ?? []), ...aliases].filter(Boolean))],
  })
}

const oldSheet = workbook.worksheets.getItem('115')
const oldValues = oldSheet.getUsedRange(true).values
for (const row of oldValues.slice(1)) {
  const name = resolveName([row[0], row[1], '', row[2], row[3]], nameMap, uniqueNames)
  const original = String(row[1] ?? '').trim()
  mergeTranslation(name, baseCorrection(name, original), [original])
}

const sheet = workbook.worksheets.getItem('121')
const used = sheet.getUsedRange(true)
const values = used.values
for (const row of values.slice(1)) {
  const name = resolveName(row, nameMap, uniqueNames)
  const original = String(row[1] ?? '').trim()
  const existing = String(row[2] ?? '').trim()
  const isAlarm = String(row[0] ?? '').startsWith('A_')
  const corrected = existing || (isAlarm
    ? baseCorrection(name, original)
    : (EXACT_CORRECTIONS.get(name) || baseCorrection(name, original)))
  if (!isAlarm) row[2] = corrected
  mergeTranslation(name, corrected || original, [original, corrected])
}

sheet.getRange(`A1:E${values.length}`).values = values
sheet.getRange(`C2:C${values.length}`).format.wrapText = false

await fs.mkdir(OUTPUT_DIR, { recursive: true })
const output = await SpreadsheetFile.exportXlsx(workbook)
await output.save(OUTPUT_XLSX)

const sorted = [...translations].sort(([a], [b]) => a.localeCompare(b))
const tsLines = [
  '/**',
  ' * SCADA point-name translations generated from docs/SCADA.UNIT.xlsx.',
  ' * `zh` is the corrected display name; `aliases` retain original SCADA wording for search.',
  ' * Regenerate after editing the workbook with the repository translation generator.',
  ' */',
  'export interface ScadaTranslationEntry {',
  '  zh: string',
  '  aliases: readonly string[]',
  '}',
  '',
  'export const SCADA_TRANSLATIONS: Readonly<Record<string, ScadaTranslationEntry>> = {',
]
for (const [name, entry] of sorted) {
  tsLines.push(`  ${quote(name)}: { zh: ${quote(entry.zh)}, aliases: [${entry.aliases.map(quote).join(', ')}] },`)
}
tsLines.push('}', '')
await fs.writeFile(OUTPUT_TS, tsLines.join('\n'), 'utf8')

console.log(JSON.stringify({ workbook: OUTPUT_XLSX, translations: OUTPUT_TS, count: translations.size }, null, 2))
