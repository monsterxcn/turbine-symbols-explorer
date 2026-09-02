import type { ObserverProfileId } from './observerProfileCatalog'

export type ObserverFaultSide = 'grid' | 'machine'

export interface FaultCodeCatalogEntry {
  code: number
  hex: string
  decimal: number
  side: ObserverFaultSide
  name: string
  troubleshooting: string
  source: string
  locator: string
  appliesTo: string
  profileId?: ObserverProfileId
}

const source20 = '变频器/龙源-国电龙源电气三代2.0MW变流器使用说明书.pdf'

function entry(
  side: ObserverFaultSide,
  hex: string,
  name: string,
  troubleshooting: string,
  locator: string,
  source = source20,
): FaultCodeCatalogEntry {
  const code = Number.parseInt(hex, 16)
  return { code, hex: `0x${hex.toUpperCase().padStart(4, '0')}`, decimal: code, side, name, troubleshooting, source, locator, appliesTo: '龙源 2.0MW/2.1MW 双馈变流器资料' }
}

/**
 * 来自本地《三代 2.0MW 变流器使用说明书》表 8.1/8.2 的结构化目录。
 * 文本保持手册原意，页面展示时不得把它升级为当前设备已确认的根因。
 */
export const LONGYUAN_FAULT_CODE_CATALOG: readonly FaultCodeCatalogEntry[] = [
  entry('grid', '0001', '机侧变流器发生故障', '检查机侧相关故障。', '第 73 页，表 8.1'),
  entry('grid', '0002', 'DC24V 控制电源丢失', '检查 AP1 的 X15.10 端子及开关电源。', '第 73 页，表 8.1'),
  entry('grid', '0003', '500A 快熔回路故障', '检查 AP1 的 X15.7 端子及相关回路，检查 500A 保险是否熔断。', '第 73 页，表 8.1'),
  entry('grid', '0006', '主滤波回路故障', '检查 AP1 的 X15.9 端子及相关回路，检查 2QS631 保险是否熔断、热继 2KR631 是否保护。', '第 73 页，表 8.1'),
  entry('grid', '0009', '并网电压测量板回路故障', '检查 AP1 的 X15.12 端子及相关回路。', '第 73 页，表 8.1'),
  entry('grid', '000B', 'UPS 供电异常', '检查 AP1 的 X15.6 端子及相关回路；持续 5 s 检测到 AC220V 电源丢失时报故障。', '第 74 页，表 8.1'),
  entry('grid', '0021', '网侧硬件 PDP 故障', '驱动板报故障、硬件过压或硬件过流。', '第 74 页，表 8.1'),
  entry('grid', '0022', '直流卸荷 (Chopper) IGBT 故障', '检查直流卸荷 IGBT 驱动板故障信号回路和供电开关电源，或更换 AP1 到 AP23 的排线。', '第 74 页，表 8.1'),
  entry('grid', '0028', '网侧 EEPROM 参数校验错误', '未正确设置网侧参数。', '第 74 页，表 8.1'),
  entry('grid', '0029', '网侧主接触器故障', '检查 AP1 的 X15.8 和 AP6 的 X10.7~X10.8；自检时检测到主接触器闭合或运行时检测到主接触器断开都会报故障。', '第 74 页，表 8.1'),
  entry('grid', '0030', '预充电故障', '控制板发出预充电命令后，50 s 直流母线电压未达到设定阈值。', '第 74 页，表 8.1'),
  entry('grid', '0031', '网侧 NTC 温度传感器故障', '最高温度与最低温度之差的绝对值大于 40 ℃。', '第 74 页，表 8.1'),
  entry('grid', '0040', '网侧 A 相过流', '按手册给出的 422 A、464 A、570 A、717 A 分段阈值和延时检查网侧 A 相电流回路。', '第 74 页，表 8.1'),
  entry('grid', '0041', '网侧 B 相过流', '按手册给出的 422 A、464 A、570 A、717 A 分段阈值和延时检查网侧 B 相电流回路。', '第 74 页，表 8.1'),
  entry('grid', '0042', '网侧 C 相过流', '按手册给出的 422 A、464 A、570 A、717 A 分段阈值和延时检查网侧 C 相电流回路。', '第 74 页，表 8.1'),
  entry('grid', '0051', '直流母线过压', '直流母线电压大于 1400 V，延时 1.33 ms 保护。', '第 74 页，表 8.1'),
  entry('grid', '0052', '直流母线欠压', '网侧调制后连续 5 s 直流母线欠压低于 1030 V。', '第 74 页，表 8.1'),
  entry('grid', '0054', '网侧功率单元过温', '功率单元温度大于 80 ℃，延时 3.3 ms 保护。', '第 74 页，表 8.1'),
  entry('grid', '0058', '网侧触发软件看门狗', '网侧触发软件看门狗。', '第 74 页，表 8.1'),
  entry('grid', '0059', '网侧进入不允许的中断', '网侧进入不允许的中断。', '第 74 页，表 8.1'),
  entry('grid', '006C', '电网过压', '按手册 690 V 基准的分段电压阈值和延时检查电网电压。', '第 74-75 页，表 8.1'),
  entry('grid', '006D', '电网欠压', '按手册 690 V 基准的分段电压阈值和延时检查电网电压。', '第 75 页，表 8.1'),
  entry('grid', '006E', '电网频率高', '电网频率高于 53 Hz，延时 1 s 保护。', '第 75 页，表 8.1'),
  entry('grid', '006F', '电网频率低', '电网频率低于 46.5 Hz，延时 1 s 保护。', '第 75 页，表 8.1'),
  entry('grid', '0070', '电网电压不平衡越限', '电网不平衡度大于 10%，延时 3 s 保护。', '第 75 页，表 8.1'),
  entry('grid', '0071', '电网电压相序错误', '负序电压大于正序电压，延时 3 s 保护。', '第 75 页，表 8.1'),
  entry('grid', '007D', '网侧功率比较保护', '网侧功率比较保护（直流卸荷保护）延时 1 s。', '第 75 页，表 8.1'),
  entry('grid', '007E', '直流卸荷投切超时', '直流卸荷未完全散热时累积投入时间超过 1 s。', '第 75 页，表 8.1'),
  entry('machine', '0081', '网侧故障', '网侧有故障；检查网侧变流器故障及网侧相关回路。', '第 75 页，表 8.2'),
  entry('machine', '0082', 'DC24V 控制电源丢失', '检查 AP3 的 X15.11 端子及开关电源。', '第 75 页，表 8.2'),
  entry('machine', '0083', '主控制回路故障', '检查 AP3 的 X15.12 端子及相关回路。', '第 75 页，表 8.2'),
  entry('machine', '0085', '功率单元散热风机过温', '散热风机温度超过 140 ℃，检查 AP9 的 X10.7 与 X10.8 及相关回路。', '第 75 页，表 8.2'),
  entry('machine', '0086', '框断过流脱扣', '检测 AP3 的 X15.16 和框架断路器。', '第 75 页，表 8.2'),
  entry('machine', '00A1', '硬件 PDP 故障', '驱动板报故障、硬件过压或硬件过流。', '第 75 页，表 8.2'),
  entry('machine', '00A8', '机侧 EEPROM 数据校验错误', '未正确设置机侧参数。', '第 75 页，表 8.2'),
  entry('machine', '00A9', '并网接触器故障', '按自检、并网、并网瞬间和脱网指令四种状态检查并网接触器反馈及接线。', '第 75-76 页，表 8.2'),
  entry('machine', '00AA', '框架断路器故障', '并网运行中检查框架断路器是否断开；给出闭合指令 1 s 后仍未闭合也报故障。', '第 76 页，表 8.2'),
  entry('machine', '00AD', '同步时间超时', '转速大于并网切入转速时，同步运行状态时间超过 30 s。', '第 76 页，表 8.2'),
  entry('machine', '00B0', '编码器故障', '电机转速大于 100 rpm 时检测到电机反转。', '第 76 页，表 8.2'),
  entry('machine', '00B1', '机侧 NTC 温度传感器故障', '持续 7.5 ms 检测到机侧模块最高温与最低温之差绝对值大于 40 ℃。', '第 76 页，表 8.2'),
  entry('machine', '00B4', '超速故障', '并网后检测到电机转速大于 2060 rpm。', '第 76 页，表 8.2'),
  entry('machine', '00B5', '发电机欠速故障', '同步或并网时检测到电机转速小于 750 rpm。', '第 76 页，表 8.2'),
  entry('machine', '00C0', '转子 A 相过流', '按手册 708 A 基准的分段阈值和延时检查转子 A 相电流回路。', '第 76 页，表 8.2'),
  entry('machine', '00C1', '转子 B 相过流', '按手册 708 A 基准的分段阈值和延时检查转子 B 相电流回路。', '第 76 页，表 8.2'),
  entry('machine', '00C2', '转子 C 相过流', '按手册 708 A 基准的分段阈值和延时检查转子 C 相电流回路。', '第 76 页，表 8.2'),
  entry('machine', '00CC', '转子接地故障', '转子三相电流之和绝对值大于等于 248 A，且在 100 ms 内持续 2.5 ms。', '第 76 页，表 8.2'),
  entry('machine', '00CD', '机侧 PI 调节受限', '机侧启动 1 s 后，电流环输出绝对值持续 20 ms 大于 200 V，故障停机。', '第 76 页，表 8.2'),
  entry('machine', '00CE', '定子 A 相过流', '按手册 1700 A 基准的分段阈值和延时检查定子 A 相电流回路。', '第 76-77 页，表 8.2'),
  entry('machine', '00CF', '定子 B 相过流', '按手册 1700 A 基准的分段阈值和延时检查定子 B 相电流回路。', '第 77 页，表 8.2'),
  entry('machine', '00D0', '定子 C 相过流', '按手册 1700 A 基准的分段阈值和延时检查定子 C 相电流回路。', '第 77 页，表 8.2'),
  entry('machine', '00D1', '直流母线过压', '按手册 1280/1310/1360/1400 V 分段阈值和延时检查直流母线。', '第 77 页，表 8.2'),
  entry('machine', '00D2', '直流母线欠压', '机侧开脉冲后电压低于 500 V，延时约 5 ms 保护。', '第 77 页，表 8.2'),
  entry('machine', '00D4', '功率单元过温故障', '功率单元温度大于 80 ℃，延时 5 ms 保护。', '第 77 页，表 8.2'),
  entry('machine', '00D8', '触发转子侧软件看门狗', '触发转子侧软件看门狗。', '第 77 页，表 8.2'),
  entry('machine', '00D9', '转子侧不允许中断', '转子侧进入不允许中断。', '第 77 页，表 8.2'),
  entry('machine', '00DA', '风机空转故障', '网侧启动到机侧同步完成过程中，发电机转速大于 1500 rpm，故障停机。', '第 77 页，表 8.2'),
  entry('machine', '00DC', '转子侧 CAN 通讯故障', '检查网侧和机侧 CAN 接线以及 AP1、AP3 控制板。', '第 77 页，表 8.2'),
  entry('machine', '00DD', '电网欠压', '按手册 690 V 基准的分段电压阈值和延时检查电网电压。', '第 77-78 页，表 8.2'),
]

const bySideAndCode = new Map(LONGYUAN_FAULT_CODE_CATALOG.map((item) => [`${item.side}:${item.code}`, item]))

export function lookupObserverFaultCode(code: number, side: ObserverFaultSide): FaultCodeCatalogEntry | undefined {
  return bySideAndCode.get(`${side}:${code}`)
}

const profileManuals: Record<ObserverProfileId, { source: string; appliesTo: string }> = {
  'longyuan-gen3-v231': {
    source: '变频器/龙源-国电龙源电气2.0MW变流器故障排查手册V1.0.pdf',
    appliesTo: '龙源第三代 2.0MW 变流器 · Observer V2.3.1 b（三期）',
  },
  'longyuan-retrofit-v241': {
    source: '变频器/龙源-2.1MW双馈变流器改造后故障排查手册.pdf',
    appliesTo: '龙源二代技改 2.1MW 双馈变流器 · Observer V2.4.1（二期）',
  },
  'longyuan-new-v320': {
    source: '变频器/国能龙源电气1.5MW-2.0MW变流器故障排查手册V3.0.pdf',
    appliesTo: '国能龙源 1.5MW/2.0MW 新变流器 · Observer20 V2.1 Sishui',
  },
}

const profileOverrides: Record<ObserverProfileId, Partial<Record<string, Pick<FaultCodeCatalogEntry, 'name' | 'troubleshooting' | 'locator'>>>> = {
  'longyuan-gen3-v231': {
    'grid:3': { name: '630A 快熔回路故障', troubleshooting: '检查 AP1 的 X15.7 端子及相关回路，检查 630A 保险是否熔断。', locator: '故障类型表，网侧故障码 03' },
    'machine:129': { name: '网侧故障', troubleshooting: '网侧有故障。', locator: '故障类型表，机侧故障码 81' },
    'grid:64': { name: '网侧 A 相过流', troubleshooting: '按本手册该故障条目的 422A 基准分段阈值和延时核对网侧 A 相电流回路。', locator: '故障类型表，网侧故障码 40' },
    'grid:65': { name: '网侧 B 相过流', troubleshooting: '按本手册该故障条目的 422A 基准分段阈值和延时核对网侧 B 相电流回路。', locator: '故障类型表，网侧故障码 41' },
    'grid:66': { name: '网侧 C 相过流', troubleshooting: '按本手册该故障条目的 422A 基准分段阈值和延时核对网侧 C 相电流回路。', locator: '故障类型表，网侧故障码 42' },
    'machine:204': { name: '转子接地故障', troubleshooting: '转子三相电流之和的绝对值>=300A，检测时间 100ms 内持续 2.5ms。', locator: '故障类型表，机侧故障码 CC' },
    'machine:210': { name: '直流母线欠压', troubleshooting: '机侧开脉冲后电压<200V，延时约 5ms 保护。', locator: '故障类型表，机侧故障码 D2' },
  },
  'longyuan-retrofit-v241': {
    'grid:3': { name: '网侧主回路熔丝故障', troubleshooting: '检查 AP1 的 X15.7 端子及相关回路，检查 500A 保险是否熔断。', locator: '故障类型表，网侧故障码 03' },
    'grid:11': { name: '230V 辅助供电异常', troubleshooting: '检查 AP1 的 X15.6 端子及相关回路，当持续 5s 检测到 AC220V 电源丢失时报故障。', locator: '故障类型表，网侧故障码 0B' },
    'machine:129': { name: '网侧故障', troubleshooting: '网侧有故障。', locator: '故障类型表，机侧故障码 81' },
    'machine:131': { name: '690V 辅助供电故障', troubleshooting: '检查 AP3 的 X15.12 端子及机舱供电、辅助电压保护熔芯。', locator: '故障类型表，机侧故障码 83' },
    'machine:133': { name: '风扇温度异常故障', troubleshooting: '检查进线柜风扇和网侧风机的温控开关及风扇本体。', locator: '故障类型表，机侧故障码 85' },
  },
  'longyuan-new-v320': {
    'grid:2': { name: '网侧 DC24V 丢失', troubleshooting: '检查 NAP1 的 X11.8 端子及开关电源。', locator: '故障类型表，网侧故障码 02' },
    'grid:3': { name: '网侧 500A 快熔断开', troubleshooting: '检查 NAP1 的 X11.5 端子及相关回路，检查主熔断器是否熔断。', locator: '第 1.5/2.0MW 故障类型表，网侧故障码 03' },
    'grid:5': { name: '网侧主滤波回路过流', troubleshooting: '检查主滤波回路电容以及电流采集回路。', locator: '第 1.5/2.0MW 故障类型表，网侧故障码 05' },
    'grid:6': { name: '网侧主滤波回路断开', troubleshooting: '检查 NAP1 的 X11.7 端子及相关回路，检查主滤波接触器是否损坏。', locator: '故障类型表，网侧故障码 06' },
    'grid:9': { name: '网侧并网电压测量板回路断开', troubleshooting: '检查 NAP1 的 X12.6 端子及相关回路。', locator: '故障类型表，网侧故障码 09' },
    'grid:11': { name: '网侧 UPS 供电异常', troubleshooting: '检查 NAP1 的 X11.4 端子及相关回路；持续 5s 检测到 AC220V 电源丢失时报故障。', locator: '故障类型表，网侧故障码 0B' },
    'grid:33': { name: '网侧触发硬件 PDP 故障', troubleshooting: '驱动板报故障、硬件过压或硬件过流。', locator: '故障类型表，网侧故障码 21' },
    'grid:34': { name: '网侧 Chopper 回路 IGBT 硬件损坏', troubleshooting: '检查直流卸荷 IGBT 驱动板故障信号回路和供电开关电源，或更换 NAP1 到 NAP6 的排线。', locator: '故障类型表，网侧故障码 22' },
    'grid:40': { name: '网侧参数校验错误', troubleshooting: '未正确设置网侧参数。', locator: '故障类型表，网侧故障码 28' },
    'grid:41': { name: '网侧主接触器故障', troubleshooting: '检查 NAP1 的 X11.6；按自检、运行和闭合指令反馈三种状态核对主接触器。', locator: '故障类型表，网侧故障码 29' },
    'grid:48': { name: '网侧预充电故障', troubleshooting: '控制板发出预充电命令后，50s 直流母线电压未达到设定阈值。', locator: '故障类型表，网侧故障码 30' },
    'grid:64': { name: '网侧 A 相过流', troubleshooting: '按本手册该故障条目的 pu/A 分段阈值和延时核对网侧 A 相电流回路。', locator: '故障类型表，网侧故障码 40' },
    'grid:65': { name: '网侧 B 相过流', troubleshooting: '按本手册该故障条目的 pu/A 分段阈值和延时核对网侧 B 相电流回路。', locator: '故障类型表，网侧故障码 41' },
    'grid:66': { name: '网侧 C 相过流', troubleshooting: '按本手册该故障条目的 pu/A 分段阈值和延时核对网侧 C 相电流回路。', locator: '故障类型表，网侧故障码 42' },
    'grid:84': { name: '网侧功率单元过温', troubleshooting: '功率单元温度>85℃，延时 1s 保护。', locator: '故障类型表，网侧故障码 54' },
    'grid:89': { name: '板子连接故障', troubleshooting: '更换 NAP1 到 NAP6 的排线，检查 NAP6 运行是否正常。', locator: '故障类型表，网侧故障码 59' },
    'grid:125': { name: '网侧功率比较故障', troubleshooting: '网侧功率比较保护（直流卸荷保护）延时 1s。', locator: '故障类型表，网侧故障码 7D' },
    'grid:126': { name: '网侧 Chopper 投切超时', troubleshooting: '直流卸荷未完全散热时累计投入时间超过 1s。', locator: '故障类型表，网侧故障码 7E' },
    'grid:81': { name: '网侧直流母线过压', troubleshooting: '直流母线电压>1400V，延时 1.33ms 保护。', locator: '第 1.5/2.0MW 故障类型表，网侧故障码 51' },
    'machine:129': { name: '网侧变流器故障', troubleshooting: '网侧有故障。', locator: '第 1.5/2.0MW 故障类型表，机侧故障码 81' },
    'machine:130': { name: 'DC24V 控制电源丢失', troubleshooting: '检查 NAP3 的 X11.5 端子及开关电源。', locator: '故障类型表，机侧故障码 82' },
    'machine:131': { name: '主控制回路故障', troubleshooting: '检查 NAP3 的 X11.6 端子及相关回路。', locator: '故障类型表，机侧故障码 83' },
    'machine:133': { name: '功率单元散热风机过温', troubleshooting: '检查 NAP3 的 X12.5 端子及相关回路。', locator: '故障类型表，机侧故障码 85' },
    'machine:134': { name: '框断过流脱扣', troubleshooting: '检测 NAP3 的 X11.8 和框架断路器。', locator: '故障类型表，机侧故障码 86' },
    'machine:176': { name: '编码器故障', troubleshooting: '检测到电机反转转速>350rpm。', locator: '故障类型表，机侧故障码 B0' },
    'machine:177': { name: '转子侧 NTC 温度传感器故障', troubleshooting: '机侧模块最高温与最低温之差的绝对值大于 40℃。', locator: '故障类型表，机侧故障码 B1' },
    'machine:192': { name: '转子 A 相过流', troubleshooting: '按本手册该故障条目的 pu/2500A 分段阈值和延时核对转子 A 相电流回路。', locator: '故障类型表，机侧故障码 C0' },
    'machine:193': { name: '转子 B 相过流', troubleshooting: '按本手册该故障条目的 pu/2500A 分段阈值和延时核对转子 B 相电流回路。', locator: '故障类型表，机侧故障码 C1' },
    'machine:194': { name: '转子 C 相过流', troubleshooting: '按本手册该故障条目的 pu/2500A 分段阈值和延时核对转子 C 相电流回路。', locator: '故障类型表，机侧故障码 C2' },
    'machine:204': { name: '转子接地故障', troubleshooting: '转子三相电流之和的绝对值大于设定值，检测持续 100ms。', locator: '故障类型表，机侧故障码 CC' },
    'machine:206': { name: '定子 A 相过流', troubleshooting: '按本手册该故障条目的 pu/In 分段阈值和延时核对定子 A 相电流回路。', locator: '故障类型表，机侧故障码 CE' },
    'machine:207': { name: '定子 B 相过流', troubleshooting: '按本手册该故障条目的 pu/In 分段阈值和延时核对定子 B 相电流回路。', locator: '故障类型表，机侧故障码 CF' },
    'machine:208': { name: '定子 C 相过流', troubleshooting: '按本手册该故障条目的 pu/In 分段阈值和延时核对定子 C 相电流回路。', locator: '故障类型表，机侧故障码 D0' },
    'machine:212': { name: '功率单元过温故障', troubleshooting: '功率单元温度>85℃，延时 1s 保护。', locator: '故障类型表，机侧故障码 D4' },
    'machine:216': { name: '电抗器过温故障', troubleshooting: '手册该行的故障排查文字为“触发转子侧软件看门狗”；应结合现场版本复核该条原表。', locator: '故障类型表，机侧故障码 D8' },
    'machine:217': { name: '板子连接故障', troubleshooting: '更换 NAP3 到 NAP9 的排线，检查配置板运行控制灯。', locator: '故障类型表，机侧故障码 D9' },
    'machine:223': { name: '功率闭环控制器饱和故障', troubleshooting: '检查定子电流互感器接线回路、定子电流相序和发电机编码器信号。', locator: '故障类型表，机侧故障码 DF' },
    'machine:224': { name: '转子电流反馈丢失', troubleshooting: '检查转子电流互感器接线回路和输入电源。', locator: '故障类型表，机侧故障码 E0' },
  },
}

const profileLocators: Record<ObserverProfileId, Record<ObserverFaultSide, string>> = {
  'longyuan-gen3-v231': { grid: 'PDF 第 5-6 页，三、故障类型（网侧故障表）', machine: 'PDF 第 7-10 页，三、故障类型（机侧故障表）' },
  'longyuan-retrofit-v241': { grid: 'PDF 第 4-6 页，三、故障类型（网侧故障表）', machine: 'PDF 第 7-10 页，三、故障类型（机侧故障表）' },
  'longyuan-new-v320': { grid: 'PDF 第 4-5 页，三、故障类型（网侧故障表）', machine: 'PDF 第 6-8 页，三、故障类型（机侧故障表）' },
}

const profileExtras: Record<ObserverProfileId, Array<[ObserverFaultSide, string, string, string]>> = {
  'longyuan-gen3-v231': [
    ['machine', 'A2', 'Crowbar IGBT 故障', '检查 Crowbar IGBT 驱动板故障信号回路和供电开关电源。'],
    ['machine', 'AC', 'Crowbar 投切超时', 'Crowbar 未完全散热时累计投入时间超过 2.5s。'],
    ['machine', 'DE', '主控安全链触发', '检查 AP3 的 X15.13 接线是否正常，检查 3K201 是否得电。'],
    ['machine', 'DF', '功率闭环饱和', '检查定子互感器接线、线序和定子电流互感器。'],
    ['machine', 'E0', '转子电流反馈丢失', '检查三相转子电流检测回路接线或相关线路板。'],
  ],
  'longyuan-retrofit-v241': [
    ['grid', '0D', '网侧预充电供电异常', '检查 AP1 的 X15.11 端子、预充电保护熔芯和加热保护开关。'],
    ['grid', '0E', '网侧加热回路供电异常', '检查 AP1 的 X15.14 端子和相关加热保护开关。'],
    ['grid', '0F', '内部风扇供电异常', '检查风扇保护开关及风扇本体。'],
    ['machine', 'DE', '主控安全链触发', '安全链输入故障。'],
    ['machine', 'DF', '功率比较闭环饱和', '功率闭环输出超过限幅值 10s。'],
    ['machine', 'E0', '转子启动电流过小', '检查转子接线及电流测量回路。'],
    ['machine', 'E1', '转子启动电流过大', '检查转子接线及电流测量回路。'],
    ['machine', 'E2', '机侧电抗器过温', '检查对应温控开关和控制柜内发热器件。'],
    ['machine', 'E3', 'PE 柜过温', '检查对应温控开关和控制柜内发热器件。'],
    ['machine', 'E4', '控制柜过温', '检查对应温控开关和控制柜内发热器件。'],
    ['machine', 'E5', '馈电柜过温', '检查对应温控开关和控制柜内发热器件。'],
    ['machine', 'E6', '网侧电抗器过温', '检查对应温控开关和控制柜内发热器件。'],
  ],
  'longyuan-new-v320': [
    ['grid', '05', '网侧主滤波回路过流', '检查主滤波回路电容以及电流采集回路。'],
    ['grid', '07', '网侧防雷故障', '检查 NAP1 的 X12.3 端子及相关回路。'],
    ['grid', '0C', '网侧电抗器过温', '检查 NAP1 的 X12.4 端子及相关回路。'],
    ['grid', '0D', '功率柜过温', '检测功率柜 PT100 测量回路（部分机型有）。'],
    ['grid', '7F', '400V 供电变压器过温', '检测网侧 400V 变压器及散热。'],
    ['machine', 'A2', 'Crowbar IGBT 故障', '检查 Crowbar IGBT 驱动板故障信号回路和供电开关电源（若配置 Crowbar）。'],
    ['machine', 'AC', 'Crowbar 投切超时', 'Crowbar 未完全散热时累计投入时间超过 2.5s（若配置 Crowbar）。'],
    ['machine', 'DE', '主控安全链触发', '检查 NAP3 板 X11.7 端子，检查主控是否输出安全链信号。'],
    ['machine', 'E1', '转子启动电流过大', '检查功率单元、排线和传感器回路。'],
    ['machine', 'E2', '转子防雷或 400V 辅变防雷反馈故障', '检测 NAP3 的 X12.4 端子。'],
  ],
}

const profileCatalogs = new Map<ObserverProfileId, Map<string, FaultCodeCatalogEntry>>()
for (const [profileId, manual] of Object.entries(profileManuals) as [ObserverProfileId, typeof profileManuals[ObserverProfileId]][]) {
  const overrides = profileOverrides[profileId]
  const catalog = new Map<string, FaultCodeCatalogEntry>()
  for (const item of LONGYUAN_FAULT_CODE_CATALOG) {
    const key = `${item.side}:${item.code}`
    const override = overrides[key]
    catalog.set(key, {
      ...item,
      ...override,
      source: manual.source,
      locator: override?.locator ? `${profileLocators[profileId][item.side]}；${override.locator}` : profileLocators[profileId][item.side],
      appliesTo: manual.appliesTo,
      profileId,
    })
  }
  for (const [side, hex, name, troubleshooting] of profileExtras[profileId]) {
    const code = Number.parseInt(hex, 16)
    catalog.set(`${side}:${code}`, {
      code,
      hex: `0x${hex.padStart(4, '0')}`,
      decimal: code,
      side,
      name,
      troubleshooting,
      source: manual.source,
      locator: profileLocators[profileId][side],
      appliesTo: manual.appliesTo,
      profileId,
    })
  }
  profileCatalogs.set(profileId, catalog)
}

export function lookupObserverFaultCodeForProfile(
  code: number,
  side: ObserverFaultSide,
  profileId: ObserverProfileId | undefined,
): FaultCodeCatalogEntry | undefined {
  return profileId ? profileCatalogs.get(profileId)?.get(`${side}:${code}`) : undefined
}

export function normalizeFaultCode(value: number | string): number | undefined {
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 ? value : undefined
  const text = value.trim()
  if (!text) return undefined
  const parsed = /^0x/i.test(text) ? Number.parseInt(text.slice(2), 16) : Number.parseInt(text, 10)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined
}
