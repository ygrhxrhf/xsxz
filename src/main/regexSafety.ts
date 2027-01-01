/**
 * 用户/站点规则正则的安全门：规则来自本机配置与规则市场，属不可信输入。
 * 长度上限之外，用一遍递归下降解析做 AST 级分析，拒绝灾难性回溯形状：
 * 嵌套量词（含多层括号、{1,}、{20} 这类外层量词）、相邻重叠量词
 * （a*a*、.*.*）、量化分组内分支重叠/可空。启发式宁可误拒一条噪音规则，
 * 也不能让整章清理挂起；正常噪音正则（字面量、字符类、单层量词、
 * 无量词的分支如 (收藏|推荐|月票)）不受影响。保存端对被拒行给出提示，
 * extract 端再对段落长度设上限作纵深防御。
 */

export const USER_REGEX_MAX_LENGTH = 200

type CharSet = { universal: boolean; chars: Set<string>; ranges: [number, number][] }

function emptySet(): CharSet {
  return { universal: false, chars: new Set(), ranges: [] }
}
function universalSet(): CharSet {
  return { universal: true, chars: new Set(), ranges: [] }
}
function charSet(ch: string): CharSet {
  const set = emptySet()
  set.chars.add(ch.toLowerCase())
  return set
}
function mergeInto(target: CharSet, source: CharSet): void {
  if (source.universal) target.universal = true
  for (const ch of source.chars) target.chars.add(ch)
  target.ranges.push(...source.ranges)
}
function setsOverlap(a: CharSet, b: CharSet): boolean {
  if (a.universal || b.universal) return true
  for (const ch of a.chars) {
    if (b.chars.has(ch)) return true
    const code = ch.codePointAt(0) ?? 0
    if (b.ranges.some(([lo, hi]) => code >= lo && code <= hi)) return true
  }
  for (const ch of b.chars) {
    const code = ch.codePointAt(0) ?? 0
    if (a.ranges.some(([lo, hi]) => code >= lo && code <= hi)) return true
  }
  return a.ranges.some(([alo, ahi]) => b.ranges.some(([blo, bhi]) => alo <= bhi && blo <= ahi))
}

interface Node {
  /** 首字符集合（可匹配的第一个字符）。 */
  first: CharSet
  /** 能否匹配空串。 */
  canEmpty: boolean
  /** 子树里有没有 max > 1 的量词（嵌套量词判据）。 */
  hasRepeat: boolean
  /** 本节点自身量词的 max（无量词为 1，* / + / {n,} 为 Infinity）。 */
  quantMax: number
  /** 量词 min（无量词为 1）。 */
  quantMin: number
  /** 子树里有首集重叠的分支（被量化时灾难性）。 */
  branchOverlap: boolean
}

function leaf(first: CharSet, canEmpty = false): Node {
  return { first, canEmpty, hasRepeat: false, quantMax: 1, quantMin: 1, branchOverlap: false }
}

class Parser {
  private pos = 0
  /** 解析中发现危险形状即置位；语法错误抛异常由外层拒绝。 */
  dangerous = false

  constructor(private readonly pattern: string) {}

  parse(): void {
    this.parseAlternation(false)
    if (this.pos !== this.pattern.length) throw new Error('trailing')
  }

  private peek(): string {
    return this.pattern[this.pos] ?? ''
  }

  /** 分支序列：branch (| branch)*，返回合并节点。 */
  private parseAlternation(inGroup: boolean): Node {
    const branches: Node[] = [this.parseSequence(inGroup)]
    while (this.peek() === '|') {
      this.pos++
      branches.push(this.parseSequence(inGroup))
    }
    if (branches.length === 1) return branches[0]!
    const first = emptySet()
    for (const branch of branches) mergeInto(first, branch.first)
    return {
      first,
      canEmpty: branches.some((b) => b.canEmpty),
      hasRepeat: branches.some((b) => b.hasRepeat),
      quantMax: 1,
      quantMin: 1,
      branchOverlap: branches.some((b) => b.branchOverlap),
    }
  }

  private parseSequence(inGroup: boolean): Node {
    const items: Node[] = []
    while (this.pos < this.pattern.length) {
      const ch = this.peek()
      if (ch === '|' || ch === ')') break
      items.push(this.parseQuantified())
    }
    if (inGroup && this.peek() !== ')' && this.peek() !== '|') throw new Error('unclosed')
    // 相邻重叠量词：a*a*、.*.*、\d+\d* 这类同一字符集连续重复匹配，
    // 回溯组合数随输入指数增长。中间隔着可空元素同样算相邻。
    let prevRepeat: Node | null = null
    for (const item of items) {
      if (prevRepeat && item.quantMax > 1 && setsOverlap(prevRepeat.first, item.first)) {
        this.dangerous = true
      }
      if (item.quantMax > 1) prevRepeat = item
      else if (!item.canEmpty) prevRepeat = null
    }
    const first = emptySet()
    for (const item of items) {
      mergeInto(first, item.first)
      if (!item.canEmpty) break
    }
    return {
      first,
      canEmpty: items.every((i) => i.canEmpty),
      hasRepeat: items.some((i) => i.hasRepeat || i.quantMax > 1),
      quantMax: 1,
      quantMin: 1,
      branchOverlap: items.some((i) => i.branchOverlap),
    }
  }

  private parseQuantified(): Node {
    const atom = this.parseAtom()
    const quant = this.parseQuantifier()
    if (!quant) return atom
    // 嵌套量词：被量化的子树里已有重复量词（((a+))+、(a+){20}、(a|b+)*）。
    if (quant.max > 1 && atom.hasRepeat) this.dangerous = true
    // 量化可空子树：(a?)+、(a|)* 会在同一位置无限重试。
    if (quant.max > 1 && atom.canEmpty) this.dangerous = true
    if (quant.max > 1 && atom.branchOverlap) this.dangerous = true
    return {
      ...atom,
      canEmpty: quant.min === 0 || atom.canEmpty,
      hasRepeat: atom.hasRepeat || quant.max > 1,
      quantMax: quant.max,
      quantMin: quant.min,
    }
  }

  private parseQuantifier(): { min: number; max: number } | null {
    const ch = this.peek()
    let quant: { min: number; max: number } | null = null
    if (ch === '*') quant = { min: 0, max: Infinity }
    else if (ch === '+') quant = { min: 1, max: Infinity }
    else if (ch === '?') quant = { min: 0, max: 1 }
    else if (ch === '{') {
      const match = /^\{(\d+)(,(\d*))?\}/.exec(this.pattern.slice(this.pos))
      if (match) {
        const min = Number(match[1])
        const max = match[2] === undefined ? min : match[3] === '' ? Infinity : Number(match[3])
        quant = { min, max }
        this.pos += match[0].length - 1
      }
    }
    if (!quant) return null
    this.pos++
    if (this.peek() === '?') this.pos++ // 懒惰后缀不改变回溯形状
    return quant
  }

  private parseAtom(): Node {
    const ch = this.peek()
    if (ch === '(') return this.parseGroup()
    if (ch === '[') return leaf(this.parseClass())
    if (ch === '\\') return this.parseEscape()
    if (ch === '.') {
      this.pos++
      return leaf(universalSet())
    }
    if (ch === '^' || ch === '$') {
      this.pos++
      return leaf(emptySet(), true)
    }
    if (ch === '*' || ch === '+' || ch === '?') throw new Error('dangling quantifier')
    this.pos++
    return leaf(charSet(ch))
  }

  private parseGroup(): Node {
    // 调用时 peek() === '('
    let rest = this.pattern.slice(this.pos)
    if (rest.startsWith('(?<')) {
      // (?<= / (?<! 断言与 (?<name> 命名组：断言直接拒绝，命名组按普通组解析
      if (rest.startsWith('(?<=') || rest.startsWith('(?<!')) throw new Error('lookbehind')
      const end = rest.indexOf('>')
      if (end < 0) throw new Error('named group')
      this.pos += end + 1
    } else if (rest.startsWith('(?:')) {
      this.pos += 3
    } else if (rest.startsWith('(?=') || rest.startsWith('(?!')) {
      throw new Error('lookahead')
    } else if (rest.startsWith('(?')) {
      // (?i) 之类内联标志：JS 不支持，交给 RegExp 构造拒绝
      throw new Error('group flag')
    } else {
      this.pos += 1
    }
    rest = this.pattern.slice(this.pos)
    void rest
    // 分支重叠检查需要逐分支看，单独解析而不是合并后看
    const branches: Node[] = [this.parseSequence(true)]
    while (this.peek() === '|') {
      this.pos++
      branches.push(this.parseSequence(true))
    }
    if (this.peek() !== ')') throw new Error('unclosed group')
    this.pos++
    const first = emptySet()
    for (const branch of branches) mergeInto(first, branch.first)
    // 分支首集重叠本身无害，被外层量词包住（含多层括号）才灾难性：
    // 把标记挂在节点上向上传播，parseQuantified 见到量化即拒绝。
    let branchOverlap = branches.some((b) => b.branchOverlap)
    for (let i = 0; i < branches.length; i++) {
      for (let j = i + 1; j < branches.length; j++) {
        if (setsOverlap(branches[i]!.first, branches[j]!.first)) branchOverlap = true
      }
    }
    return {
      first,
      canEmpty: branches.some((b) => b.canEmpty),
      hasRepeat: branches.some((b) => b.hasRepeat),
      quantMax: 1,
      quantMin: 1,
      branchOverlap,
    }
  }

  private parseClass(): CharSet {
    // 调用时 peek() === '['
    this.pos++
    let negated = false
    if (this.peek() === '^') {
      negated = true
      this.pos++
    }
    const set = emptySet()
    let first = true
    let prevChar: string | null = null
    while (this.pos < this.pattern.length) {
      const ch = this.peek()
      if (ch === ']' && !first) {
        this.pos++
        return negated ? universalSet() : set
      }
      first = false
      if (ch === '\\') {
        const esc = this.parseEscape()
        mergeInto(set, esc.first)
        prevChar = null
        continue
      }
      if (ch === '-' && prevChar !== null && this.pattern[this.pos + 1] !== ']') {
        this.pos++
        const hi = this.peek()
        if (hi === '\\') {
          mergeInto(set, universalSet())
          this.parseEscape()
        } else {
          set.ranges.push([prevChar.codePointAt(0) ?? 0, hi.codePointAt(0) ?? 0])
          this.pos++
        }
        prevChar = null
        continue
      }
      set.chars.add(ch.toLowerCase())
      prevChar = ch
      this.pos++
    }
    throw new Error('unclosed class')
  }

  private parseEscape(): Node {
    // 调用时 peek() === '\\'
    this.pos++
    const ch = this.peek()
    if (!ch) throw new Error('trailing escape')
    this.pos++
    if (ch >= '1' && ch <= '9') throw new Error('backreference')
    if (ch === 'd') return leaf({ universal: false, chars: new Set(), ranges: [[48, 57]] })
    if (ch === 'w') {
      return leaf({
        universal: false,
        chars: new Set(['_']),
        ranges: [
          [48, 57],
          [97, 122],
        ],
      })
    }
    if (ch === 's') return leaf(charSet(' '))
    if (ch === 'D' || ch === 'W' || ch === 'S') return leaf(universalSet())
    if (ch === 'b' || ch === 'B') return leaf(emptySet(), true)
    if (ch === 'n') return leaf(charSet('\n'))
    if (ch === 'r') return leaf(charSet('\r'))
    if (ch === 't') return leaf(charSet('\t'))
    if (ch === 'x' || ch === 'u') {
      // \xNN / \uNNNN / \u{...}：按通用集处理，宁可误拒相邻量词也不漏
      const hex = ch === 'x' ? /^[0-9a-fA-F]{2}/ : /^(?:\{[0-9a-fA-F]+\}|[0-9a-fA-F]{4})/
      const match = hex.exec(this.pattern.slice(this.pos))
      if (match) this.pos += match[0].length
      return leaf(universalSet())
    }
    return leaf(charSet(ch))
  }
}

export function isSafeUserRegex(pattern: string): boolean {
  if (!pattern || pattern.length > USER_REGEX_MAX_LENGTH) return false
  try {
    new RegExp(pattern, 'i')
  } catch {
    return false
  }
  try {
    const parser = new Parser(pattern)
    parser.parse()
    return !parser.dangerous
  } catch {
    return false
  }
}

/** 保存端提示用：逐行找出会被安全门拒绝的噪音正则行（空行不算）。 */
export function rejectedCleanPatternLines(value: string | undefined): string[] {
  if (typeof value !== 'string') return []
  const rejected: string[] = []
  for (const line of value.split('\n')) {
    const text = line.trim()
    if (text && !isSafeUserRegex(text)) rejected.push(text)
  }
  return rejected
}
