import { useMemo, useState } from 'react'
import type { SymbolsDoc, SymbolTable } from '../../types'
import { IconSearch } from '../../components/icons'
import { ParamEmpty } from '../../components/ParamEmpty'

/** 滤波/调度表卡片（倍福 <Tables>）：列为各行 Value 名的并集 */
function TableCard({ table }: { table: SymbolTable }) {
  const columns = useMemo(() => {
    const names: string[] = []
    for (const row of table.rows) {
      for (const value of row.values) if (!names.includes(value.name)) names.push(value.name)
    }
    return names
  }, [table])
  return (
    <details className="table-card">
      <summary>
        <b>{table.name}</b>
        {table.description && <span className="tc-desc">{table.description}</span>}
        <em>{table.rows.length} 行</em>
      </summary>
      <div className="tc-grid-wrap">
        <table className="param-table tc-grid">
          <thead>
            <tr>
              <th>行 <span className="en">Row</span></th>
              {columns.map((name) => <th key={name}>{name}</th>)}
              <th>源表:行 <span className="en">Source</span></th>
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row) => (
              <tr key={row.name}>
                <td>{row.name}</td>
                {columns.map((name) => (
                  <td key={name}>{row.values.find((value) => value.name === name)?.value ?? <ParamEmpty />}</td>
                ))}
                <td className="pt-source">{row.sourceSheet || '—'}:{row.sourceRow || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

export function TablesBrowser({ doc }: { doc: SymbolsDoc }) {
  const [filter, setFilter] = useState('')
  const query = filter.trim().toLowerCase()
  const visible = useMemo(
    () =>
      doc.tables.filter(
        (table) =>
          !query ||
          table.name.toLowerCase().includes(query) ||
          table.description.toLowerCase().includes(query),
      ),
    [doc, query],
  )
  return (
    <div className="param-browser">
      <div className="param-toolbar">
        <div className="param-filter">
          <IconSearch size={15} />
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={`在 ${doc.tables.length} 张滤波/调度表中筛选…`}
            aria-label="筛选表"
          />
        </div>
        <span className="param-count">{visible.length} / {doc.tables.length} 张</span>
      </div>
      <div className="tables-scroll">
        {visible.map((table) => <TableCard key={table.name} table={table} />)}
        {visible.length === 0 && (
          <div className="pt-empty" style={{ padding: 24, textAlign: 'center' }}>没有匹配 “{filter}” 的表</div>
        )}
      </div>
    </div>
  )
}
