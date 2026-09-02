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

export function normalizeFaultCode(value: number | string): number | undefined {
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 ? value : undefined
  const text = value.trim()
  if (!text) return undefined
  const parsed = /^0x/i.test(text) ? Number.parseInt(text.slice(2), 16) : Number.parseInt(text, 10)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined
}
