import type { ConverterSide } from '../../../lib/converter/flt'
import { formatFaultCode } from '../../../lib/converter/flt'
import { SIDE_LABEL, type FaultCodeBook, type FaultLookup } from '../../../lib/converter/faultCodes'

interface Props {
  side: ConverterSide
  code: number
  lookup: FaultLookup | null
  book: FaultCodeBook | null
  /** 当前型号对应的手册键（未知型号为 null） */
  manualKey: string | null
}

/** 故障代码与排查手册条目 */
export function FaultCodeCard({ side, code, lookup, book, manualKey }: Props) {
  const manual = lookup ? book?.manuals[lookup.manual] : undefined
  const expected = manualKey ? book?.manuals[manualKey] : undefined
  return (
    <section className={`fault-card ${lookup ? '' : 'unknown'}`} aria-label="故障代码">
      <div className="fc-code">
        <span className="fc-hex">{formatFaultCode(code)}</span>
        <span className="fc-dec">十进制 {code} · {SIDE_LABEL[side].zh}</span>
      </div>
      <div className="fc-body">
        {!book ? (
          <p className="fc-advice">正在加载故障排查手册…</p>
        ) : lookup ? (
          <>
            <h3 className="fc-name">{lookup.name}</h3>
            <p className="fc-advice">{lookup.advice}</p>
            <p className="fc-source">
              出处：《{manual?.title ?? lookup.manual}》{manual?.revision ? ` ${manual.revision}` : ''}
              {!lookup.exact && (
                <span className="fc-warn">
                  {expected ? `当前型号对应的《${expected.title}》未收录此代码，` : '未确定型号，'}以上为其他手册中的同号条目，仅供参考
                </span>
              )}
            </p>
          </>
        ) : (
          <>
            <h3 className="fc-name">手册未收录</h3>
            <p className="fc-advice">三份故障排查手册中都没有此故障代码，请记录文件编号后联系厂家。</p>
          </>
        )}
      </div>
    </section>
  )
}
