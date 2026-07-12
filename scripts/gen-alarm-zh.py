#!/usr/bin/env python3
"""
从《2MW风电机组部分故障中英对照列表.xlsx》生成 src/lib/alarmZhOverride.ts。

用法（在 web/ 目录下）：
    python3 scripts/gen-alarm-zh.py [xlsx路径]

xlsx 默认取 docs/2MW风电机组部分故障中英对照列表.xlsx。
表格格式：第一行为表头，需含 Name（A_xx 通道名）与 故障名称（中文名）两列；
可选 故障类别 列（分组标签，出现在每组第一行）用于生成分组注释。
"""

import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
XLSX = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'docs' / '2MW风电机组部分故障中英对照列表.xlsx'
OUT = ROOT / 'src' / 'lib' / 'alarmZhOverride.ts'

HEADER = '''/**
 * 报警中文名人工对照表（最高优先级）。
 *
 * 由 scripts/gen-alarm-zh.py 从《2MW风电机组部分故障中英对照列表.xlsx》生成，
 * 请勿手工编辑本文件——修改 xlsx 后重新运行脚本即可。
 * 未覆盖的报警将回退到 symbols.xml 内建 DisplayNamezh_CN 字段，再回退到词典合成。
 */
export const ALARM_ZH_OVERRIDE: Record<string, string> = {
'''


def main() -> None:
    wb = openpyxl.load_workbook(XLSX, read_only=True, data_only=True)
    ws = wb[wb.sheetnames[0]]
    rows = ws.iter_rows(values_only=True)
    head = [str(c).strip() if c is not None else '' for c in next(rows)]
    try:
        i_name = head.index('Name')
        i_zh = head.index('故障名称')
    except ValueError:
        sys.exit(f'表头缺少 Name / 故障名称 列，实际表头: {head}')
    i_group = head.index('故障类别') if '故障类别' in head else None

    entries: list[tuple[str, str, str]] = []  # (group, name, zh)
    seen: dict[str, str] = {}
    dup_warn: list[str] = []
    group = ''
    for row in rows:
        cells = [str(c).strip() if c is not None else '' for c in row]
        if i_group is not None and cells[i_group]:
            group = cells[i_group]
        name, zh = cells[i_name], cells[i_zh].replace('变流器', '变频器')
        if not name or not zh:
            continue
        if not name.startswith('A_'):
            print(f'跳过非 A_ 名称: {name!r}')
            continue
        if name in seen:
            if seen[name] != zh:
                dup_warn.append(f'{name}: {seen[name]!r} vs {zh!r}（保留前者）')
            continue
        seen[name] = zh
        entries.append((group, name, zh))

    lines = [HEADER]
    last_group = None
    for grp, name, zh in entries:
        if grp != last_group and grp:
            lines.append(f'  // ---- {grp} ----\n')
            last_group = grp
        zh_escaped = zh.replace('\\', '\\\\').replace("'", "\\'")
        lines.append(f"  {name}: '{zh_escaped}',\n")
    lines.append('}\n')
    OUT.write_text(''.join(lines), encoding='utf-8')

    print(f'共写入 {len(entries)} 条对照 → {OUT.relative_to(ROOT)}')
    if dup_warn:
        print('重复且不一致的条目：')
        for w in dup_warn:
            print(' ', w)


if __name__ == '__main__':
    main()
