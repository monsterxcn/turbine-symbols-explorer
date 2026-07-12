import type { Channel, SymbolsDoc } from '../types'
import { describeFilter } from '../lib/channels'
import { Expr } from './Expr'

export function FilterSummary({ channel, doc }: { channel: Channel; doc: SymbolsDoc }) {
  if (!channel.FilterType) return <span className="param-empty">-</span>
  return (
    <span className="filter-summary" title={describeFilter(channel.FilterType)} onClick={(event) => event.stopPropagation()}>
      <span>{channel.FilterType}</span>
      {channel.TimeParameter && (
        <span className="filter-argument">
          (<Expr code={channel.TimeParameter} doc={doc} />)
        </span>
      )}
    </span>
  )
}
