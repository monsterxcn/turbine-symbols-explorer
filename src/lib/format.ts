/**
 * symbols 表达式/语句的轻量格式化器。
 * 不引入 prettier（其 standalone + parser 体积过大，且这些 C 风格表达式并非合法 JS）。
 *
 * 规则：
 * - 二元运算符（&& || 比较 算术）两侧各一个空格；一元 !/- 与操作数间无空格
 * - 逗号后一个空格；括号内侧无空格；函数名与 ( 之间无空格
 * - 顶层 ';' 拆分：每行一条语句
 * - 单行过长的条件按顶层 && / || 换行（运算符留在行尾）
 */

const TOKEN_RE =
  /[A-Za-z_][A-Za-z0-9_]*|\d+\.?\d*(?:[eE][+-]?\d+)?[fF]?|\.\d+(?:[eE][+-]?\d+)?[fF]?|&&|\|\||<=|>=|==|!=|[-+*/%<>=!,;()?:]|\S/g

const BINARY = new Set(['&&', '||', '<=', '>=', '==', '!=', '<', '>', '=', '+', '*', '/', '%', '?', ':'])
/** 换行阈值：格式化后超过该宽度的条件按顶层逻辑运算符折行 */
const WRAP_COL = 46

type Tok = { t: string; unary?: boolean }

function tokenize(code: string): Tok[] {
  const toks: Tok[] = []
  for (const m of code.matchAll(TOKEN_RE)) {
    const t = m[0]
    if (t === '!' || t === '-') {
      const prev = toks[toks.length - 1]?.t
      // 行首、二元运算符后、( 后、, 后 → 一元
      const unary = !prev || BINARY.has(prev) || prev === '(' || prev === ',' || prev === '!' || prev === '-' || prev === ';'
      toks.push({ t, unary })
    } else {
      toks.push({ t })
    }
  }
  return toks
}

const isWord = (t: string) => /^[A-Za-z_0-9.]/.test(t)

/** 单条语句的 token 流 → 规范化文本（含顶层折行位点信息） */
function renderStatement(toks: Tok[]): string {
  // 先渲染为一行，同时记录顶层 && / || 之后的位置
  let out = ''
  let depth = 0
  const breakPos: number[] = []
  for (let i = 0; i < toks.length; i++) {
    const { t } = toks[i]
    const prev = toks[i - 1]
    const sep = (() => {
      if (!prev) return ''
      const p = prev.t
      if (p === '(' || ((p === '!' || p === '-') && prev.unary)) return ''
      if (t === ')' || t === ',' || t === ';') return ''
      if (t === '(') return isWord(p) || p === ')' ? '' : ' '
      return ' '
    })()
    out += sep + t
    if (t === '(') depth++
    if (t === ')') depth--
    if ((t === '&&' || t === '||') && depth === 0) breakPos.push(out.length)
  }
  if (out.length <= WRAP_COL || breakPos.length === 0) return out
  // 在顶层逻辑运算符后折行
  let res = ''
  let last = 0
  for (const p of breakPos) {
    res += out.slice(last, p) + '\n'
    last = p + 1 // 跳过运算符后的空格
  }
  res += out.slice(last)
  return res
}

/**
 * 格式化表达式或语句序列。
 * 顶层分号拆分为多行；保留语句末尾的分号。
 */
export function formatCode(code: string): string {
  const toks = tokenize(code)
  if (toks.length === 0) return code.trim()
  const statements: Tok[][] = []
  let cur: Tok[] = []
  let depth = 0
  let hadSemi = false
  for (const tok of toks) {
    if (tok.t === '(') depth++
    if (tok.t === ')') depth--
    if (tok.t === ';' && depth <= 0) {
      hadSemi = true
      if (cur.length) statements.push(cur)
      cur = []
      continue
    }
    cur.push(tok)
  }
  if (cur.length) statements.push(cur)
  const suffix = hadSemi ? ';' : ''
  return statements.map((s) => renderStatement(s) + suffix).join('\n')
}
