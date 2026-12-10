/** 术语统一：XML、SCADA 与对照表中的“变流器”一律显示为“变频器” */
export const normalizeZh = (value: string): string => value.replaceAll('变流器', '变频器')
