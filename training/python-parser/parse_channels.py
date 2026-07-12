"""
将联合动力风机 symbols.xml 文件中的 <Channel> 条目解析为 XLSX 格式，包含以下功能：
1. 解析 XML 文件，提取 <Channel> 条目及其子元素，构建一个包含所有字段的表格。
2. 对于包含条件表达式的字段（如 AlarmCondition、ResetCondition、Expression 等），将其中的 X_GetYyy() 函数替换为 X_Yyy，并注明 P_xxx 类型变量默认值。
3. 构建一个信号链表格，显示每个原始信号（具有 BachmannAddress 的 Channel）及其下游所有相关信号，以树状结构展示信号之间的关系。
4. 在XLSX中使用不同的颜色或格式区分原始信号、下游信号和报警信号（以A_开头的信号）。对于条件表达式中的参数（P_xxx），在XLSX中以蓝色字体显示，并在括号中注明其初始值。
5. 输出两个工作表：一个包含所有 Channel 的详细信息，另一个专门展示巴赫曼主控输入输出信号链和相关报警信息。

使用之前先运行以下命令安装 xlsxwriter 库：
pip install xlsxwriter

使用示例：
python parse_channels.py path/to/channels.xml -o output_channels.xlsx

GitHub@monsterxcn
"""

import argparse
import os
import re
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict
import xlsxwriter


def replace_get_functions(text):
    # Replace X_GetYyy() with X_Yyy
    pattern = r'(\w+)_Get(\w+)\(\)'
    return re.sub(pattern, r'\1_\2', text)


def extract_referenced_variables(text):
    """Extract all X_Yyy style variables from text (e.g., CI_xxx, D_xxx, P_xxx)"""
    if not text:
        return []
    pattern = r'\b([A-Z]_[A-Za-z0-9_]+)'
    matches = re.findall(pattern, text)
    return list(set(matches))


def parse_channels(xml_path):
    tree = ET.parse(xml_path)
    root = tree.getroot()

    channels = []
    headers = []
    tags_seen = set()
    channel_by_name = {}

    for channels_node in root.findall('.//Channels'):
        for channel in channels_node.findall('Channel'):
            row = {}
            for child in list(channel):
                tag = child.tag
                text = child.text.strip() if child.text is not None else ''
                # Apply replacement for condition-like fields
                if 'Condition' in tag or 'Expression' in tag or tag in ['AlarmCondition', 'ResetCondition']:
                    text = replace_get_functions(text)
                row[tag] = text
                if tag not in tags_seen:
                    tags_seen.add(tag)
                    headers.append(tag)
            channels.append(row)
            if 'Name' in row:
                channel_by_name[row['Name']] = row

    if not channels:
        raise ValueError('No <Channel> elements found under <Channels> in the XML file.')

    return headers, channels, channel_by_name


def build_signal_tree(channel_name, channel_by_name, visited=None, max_depth=10):
    """Build a tree structure of signals to avoid duplicates"""
    if visited is None:
        visited = set()
    if max_depth <= 0 or channel_name in visited:
        return {'name': channel_name, 'children': []}
    
    visited.add(channel_name)
    
    # Collect all unique downstream channels
    children_dict = {}
    
    for name, channel in channel_by_name.items():
        if name in visited:
            continue
        # Check if current channel is referenced
        for field in ['AlarmCondition', 'Expression', 'CalibrationExpression']:
            field_value = channel.get(field, '')
            if channel_name in field_value:
                # Only add once (using dict ensures uniqueness)
                if name not in children_dict:
                    child_tree = build_signal_tree(name, channel_by_name, visited.copy(), max_depth - 1)
                    children_dict[name] = child_tree
                break
    
    return {'name': channel_name, 'children': list(children_dict.values())}


def format_tree_to_lines(tree):
    """Format tree structure to list of (text, is_alarm) tuples for each line"""
    lines = []
    
    def traverse(node, prefix="", is_last=True):
        # Current node
        connector = "└─ " if is_last else "├─ "
        text = prefix + connector + node['name']
        is_alarm = node['name'].startswith('A_')
        lines.append((text, is_alarm))
        
        # Prepare prefix for children
        extension = "   " if is_last else "│  "
        new_prefix = prefix + extension
        
        # Traverse children
        for i, child in enumerate(node['children']):
            is_last_child = (i == len(node['children']) - 1)
            traverse(child, new_prefix, is_last_child)
    
    # Handle root node
    lines.append((tree['name'], tree['name'].startswith('A_')))
    
    for i, child in enumerate(tree['children']):
        is_last = (i == len(tree['children']) - 1)
        traverse(child, "", is_last)
    
    return lines


def extract_alarm_nodes(tree):
    """Collect unique A_ alarm node names from a signal tree."""
    alarms = []
    seen = set()

    def traverse(node):
        if node['name'].startswith('A_') and node['name'] not in seen:
            seen.add(node['name'])
            alarms.append(node['name'])
        for child in node['children']:
            traverse(child)

    traverse(tree)
    return alarms


def build_signal_trace_table(channels, channel_by_name):
    """Build table of channels with BachmannAddress and their signal chains"""
    raw_signals = [ch for ch in channels if ch.get('BachmannAddress')]
    trace_data = []
    
    for channel in raw_signals:
        name = channel.get('Name', '')
        signal_tree = build_signal_tree(name, channel_by_name)
        tree_lines = format_tree_to_lines(signal_tree)
        
        alarm_names = extract_alarm_nodes(signal_tree)
        alarm_display_names = [channel_by_name.get(a, {}).get('DisplayNameen_GB', '') for a in alarm_names]
        alarm_info = []
        for a in alarm_names:
            alarm_level = channel_by_name.get(a, {}).get('AlarmLevel', '')
            alarm_reset = channel_by_name.get(a, {}).get('AlarmReset', '')
            if alarm_level and alarm_reset:
                alarm_info.append(f"{alarm_level}/{alarm_reset}")
            else:
                alarm_info.append(alarm_level or alarm_reset)
        
        trace_data.append({
            'Name': name,
            'DisplayName': channel.get('DisplayNameen_GB', name),
            'Description': channel.get('Descriptionen_GB', ''),
            'DataType': channel.get('DataType', ''),
            'BachmannAddress': channel.get('BachmannAddress', ''),
            'SignalChain': tree_lines,
            'FaultNames': alarm_names,
            'FaultDisplayNames': alarm_display_names,
            'FaultAlarmInfo': alarm_info,
            'InitialValue': channel.get('InitialValue', '')
        })
    
    return trace_data


def _build_rich_string_parts(text, channel_by_name):
    """Build rich string parts with P_xxx parameters in blue"""
    if not text:
        return [(text, 'normal')]
    
    # Find all P_xxx references
    pattern = r'\bP_([A-Za-z0-9_]+)\b'
    matches = list(re.finditer(pattern, text))
    
    if not matches:
        return [(text, 'normal')]
    
    parts = []
    last_end = 0
    
    for match in matches:
        var_name = f'P_{match.group(1)}'
        # Find the channel with this name
        initial_value = ''
        for name, channel in channel_by_name.items():
            if name == var_name:
                initial_value = channel.get('InitialValue', '')
                break
        
        # Add text before this match
        if match.start() > last_end:
            parts.append((text[last_end:match.start()], 'normal'))
        
        # Add the parameter with initial value in blue
        param_text = f'{var_name}({initial_value})' if initial_value else var_name
        parts.append((param_text, 'blue'))
        last_end = match.end()
    
    # Add remaining text
    if last_end < len(text):
        parts.append((text[last_end:], 'normal'))
    
    return parts


def _calculate_column_widths(headers, channels):
    """Calculate appropriate column widths based on content"""
    col_widths = {}
    
    for col_idx, header in enumerate(headers):
        # Start with header width
        max_width = len(header) + 2
        
        # Check channel data
        for channel in channels:
            value = str(channel.get(header, ''))
            # Count visible width (rough estimate)
            lines = value.split('\n')
            for line in lines:
                max_width = max(max_width, len(line) + 1)
        
        # Cap at reasonable maximum
        max_width = min(max_width, 60)
        col_widths[col_idx] = max_width
    
    return col_widths


def save_to_xlsx(headers, channels, output_path, channel_by_name):
    """Save channels to XLSX with xlsxwriter for rich formatting"""
    workbook = xlsxwriter.Workbook(output_path)
    
    # Define formats
    header_format = workbook.add_format({
        'bold': True,
        'font_color': 'white',
        'bg_color': '#366092',
        'text_wrap': True,
        'valign': 'vcenter',
        'align': 'center',
        'border': 1
    })
    
    normal_format = workbook.add_format({
        'text_wrap': True,
        'valign': 'top',
        'align': 'left',
        'border': 1,
        'font_size': 10
    })
    
    blue_format = workbook.add_format({
        'font_color': '#0070C0',
        'bold': True,
        'font_size': 10
    })
    
    # ===== Sheet 1: All Channels =====
    ws1 = workbook.add_worksheet("All Channels")
    
    # Write headers
    for col, header in enumerate(headers):
        ws1.write(0, col, header, header_format)
    
    # Calculate and set column widths
    col_widths = _calculate_column_widths(headers, channels)
    for col, width in col_widths.items():
        ws1.set_column(col, col, width)
    
    # Write data with rich formatting for parameters
    for row_idx, channel in enumerate(channels, 1):
        # Set row height to auto
        ws1.set_row(row_idx, None)
        
        for col_idx, header in enumerate(headers):
            value = channel.get(header, '')
            
            # Use rich string for condition fields with parameters
            if ('Condition' in header or 'Expression' in header) and value:
                parts = _build_rich_string_parts(value, channel_by_name)
                if len(parts) > 1:
                    # Multiple parts, use rich_string
                    rich_parts = []
                    for text, style in parts:
                        if style == 'blue':
                            rich_parts.extend([blue_format, text])
                        else:
                            rich_parts.extend([normal_format, text])
                    ws1.write_rich_string(row_idx, col_idx, *rich_parts, normal_format)
                else:
                    ws1.write(row_idx, col_idx, value, normal_format)
            else:
                ws1.write(row_idx, col_idx, value, normal_format)
    
    # Freeze first row
    ws1.freeze_panes(1, 0)
    
    # ===== Sheet 2: Signal Trace =====
    ws2 = workbook.add_worksheet("Signal Trace")
    
    trace_data = build_signal_trace_table(channels, channel_by_name)
    
    # Headers for trace table
    trace_headers = ['Name', 'DisplayName', 'Description', 'DataType', 'BachmannAddress', 
                     'SignalChain', 'FaultNames', 'FaultDisplayNames', 'FaultAlarmInfo', 'InitialValue']
    
    # Write headers
    for col, header in enumerate(trace_headers):
        ws2.write(0, col, header, header_format)
    
    # Calculate and set column widths for trace table
    trace_col_widths = {
        0: 25,  # Name
        1: 30,  # DisplayName
        2: 35,  # Description
        3: 12,  # DataType
        4: 30,  # BachmannAddress
        5: 100, # SignalChain (increased for tree structure)
        6: 25,  # FaultNames
        7: 35,  # FaultDisplayNames
        8: 20,  # FaultAlarmInfo
        9: 15   # InitialValue
    }
    
    for col, width in trace_col_widths.items():
        ws2.set_column(col, col, width)
    
    # Write trace data
    for row_idx, trace in enumerate(trace_data, 1):
        # Calculate row height based on number of lines in SignalChain or fault lists
        signal_chain = trace.get('SignalChain', [])
        fault_names = trace.get('FaultNames', [])
        num_lines = max(
            len(signal_chain) if isinstance(signal_chain, list) else 1,
            len(fault_names) if isinstance(fault_names, list) else 1
        )
        # Approximately 15 points per line with some padding
        row_height = max(15, num_lines * 15 + 5)
        ws2.set_row(row_idx, row_height)
        
        for col_idx, header in enumerate(trace_headers):
            value = trace.get(header, '')
            
            # Special handling for SignalChain with tree lines
            if header == 'SignalChain' and isinstance(value, list):
                # value is a list of (text, is_alarm) tuples
                if len(value) > 0:
                    # Build rich string parts with newlines
                    rich_parts = []
                    for i, (text, is_alarm) in enumerate(value):
                        # Add newline except for the last line
                        text_with_newline = text + ('\n' if i < len(value) - 1 else '')
                        
                        if is_alarm:
                            rich_parts.extend([blue_format, text_with_newline])
                        else:
                            rich_parts.extend([normal_format, text_with_newline])
                    
                    # Need at least 3 parts (format, text, format, text, ...)
                    if len(rich_parts) >= 3:
                        # Ensure it ends with a format
                        if len(rich_parts) % 2 == 1:
                            rich_parts.append(normal_format)
                        ws2.write_rich_string(row_idx, col_idx, *rich_parts)
                    else:
                        # Too few parts, write as plain text
                        plain_text = '\n'.join([t for t, _ in value])
                        ws2.write(row_idx, col_idx, plain_text, normal_format)
                else:
                    ws2.write(row_idx, col_idx, '', normal_format)
            elif header in ['FaultNames', 'FaultDisplayNames', 'FaultAlarmInfo'] and isinstance(value, list):
                ws2.write(row_idx, col_idx, '\n'.join(value), normal_format)
            else:
                ws2.write(row_idx, col_idx, value, normal_format)
    
    # Freeze first row
    ws2.freeze_panes(1, 0)
    
    workbook.close()


def main():
    parser = argparse.ArgumentParser(description='Parse <Channels> / <Channel> entries from XML and export to XLSX.')
    parser.add_argument('xml_file', help='Path to the XML file')
    parser.add_argument('-o', '--output', help='Output XLSX file path')
    args = parser.parse_args()

    xml_path = args.xml_file
    if not os.path.isfile(xml_path):
        print(f'Error: XML file not found: {xml_path}', file=sys.stderr)
        sys.exit(1)

    headers, channels, channel_by_name = parse_channels(xml_path)
    output_path = args.output
    if not output_path:
        base, _ = os.path.splitext(xml_path)
        output_path = base + '_channels.xlsx'

    save_to_xlsx(headers, channels, output_path, channel_by_name)
    print(f'Parsed {len(channels)} channels and wrote XLSX to: {output_path}')


if __name__ == '__main__':
    main()
