import { ChapterStringDecoder } from './chapterStringDecoder'

type Container = { kind: 'object' | 'array'; state: string; key?: string }
type Field = 'body' | 'bodyRaw'

/** Validates a complete JSON document without retaining string or number values.
 * The sink receives bounded text chunks for root body/bodyRaw strings; reset is
 * emitted for every duplicate root property, including non-string values.
 */
export class ChapterJsonStream {
  private stack: Container[] = []
  private root = 'value'
  private string: ChapterStringDecoder | null = null
  private stringRole: 'key' | 'value' = 'value'
  private stringField: Field | null = null
  private key = ''
  private literal = ''
  private number = ''
  private numberActive = false
  private output = ''
  private outputField: Field | null = null
  private events: Array<{ field: Field; reset?: true; string?: boolean; text?: string }> = []

  private error(): never { throw new Error('章节 JSON 格式无效') }
  private flush(): void {
    if (this.output && this.outputField) this.events.push({ field: this.outputField, text: this.output })
    this.output = ''
    this.outputField = null
  }
  private target(): Field | null {
    const top = this.stack[this.stack.length - 1]
    return this.stack.length === 1 && top?.kind === 'object' && (top.key === 'body' || top.key === 'bodyRaw') ? top.key : null
  }
  private valueDone(): void {
    const top = this.stack[this.stack.length - 1]
    if (!top) { this.root = 'done'; return }
    top.state = 'comma'
  }
  private startValue(c: string): boolean {
    const field = this.target()
    if (field) { this.flush(); this.events.push({ field, reset: true, string: c === '"' }) }
    if (c === '"') {
      this.string = new ChapterStringDecoder(Boolean(field))
      this.stringRole = 'value'; this.stringField = field
      return true
    }
    if (c === '{' || c === '[') {
      if (this.stack.length >= 128) throw new Error('章节 JSON 嵌套超过 128 层')
      this.stack.push({ kind: c === '{' ? 'object' : 'array', state: c === '{' ? 'keyOrEnd' : 'valueOrEnd' })
      return true
    }
    if (c === 't' || c === 'f' || c === 'n') {
      this.literal = c === 't' ? 'rue' : c === 'f' ? 'alse' : 'ull'
      return true
    }
    if (c === '-' || (c >= '0' && c <= '9')) {
      this.numberActive = true
      this.number = c === '-' ? 'minus' : c === '0' ? 'zero' : 'int'
      return true
    }
    this.error()
  }
  private numeric(c: string): boolean {
    const digit = c >= '0' && c <= '9'
    switch (this.number) {
      case 'minus': if (digit) { this.number = c === '0' ? 'zero' : 'int'; return true } break
      case 'zero': case 'int':
        if (digit && this.number === 'int') return true
        if (c === '.') { this.number = 'dot'; return true }
        if (c === 'e' || c === 'E') { this.number = 'exp'; return true }
        if (digit) this.error()
        this.numberActive = false; this.valueDone(); return false
      case 'dot': if (digit) { this.number = 'fraction'; return true } break
      case 'fraction':
        if (digit) return true
        if (c === 'e' || c === 'E') { this.number = 'exp'; return true }
        this.numberActive = false; this.valueDone(); return false
      case 'exp': if (c === '+' || c === '-') { this.number = 'expSign'; return true }; if (digit) { this.number = 'expDigits'; return true }; break
      case 'expSign': if (digit) { this.number = 'expDigits'; return true }; break
      case 'expDigits': if (digit) return true; this.numberActive = false; this.valueDone(); return false
    }
    this.error()
  }
  push(chunk: string): Array<{ field: Field; reset?: true; string?: boolean; text?: string }> {
    this.events = []
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i]
      if (this.string) {
        const result = this.string.push(c)
        if (this.stringRole === 'key') {
          this.key += result.text
          if (this.key.length > 4096) throw new Error('章节 JSON 键超过 4096 个 UTF-16 单元')
        } else if (this.stringField && result.text) {
          this.outputField = this.stringField
          this.output += result.text
        }
        if (result.done) {
          this.string = null
          if (this.stringRole === 'key') {
            const top = this.stack[this.stack.length - 1]
            top.key = this.key; top.state = 'colon'; this.key = ''
          } else { this.flush(); this.valueDone() }
        }
        continue
      }
      if (this.literal) {
        if (c !== this.literal[0]) this.error()
        this.literal = this.literal.slice(1)
        if (!this.literal) this.valueDone()
        continue
      }
      if (this.numberActive) { if (this.numeric(c)) continue; i--; continue }
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') continue
      const top = this.stack[this.stack.length - 1]
      if (!top) {
        if (this.root !== 'value' || c !== '{') this.error()
        this.startValue(c); continue
      }
      if (top.kind === 'object') {
        if (top.state === 'keyOrEnd' || top.state === 'key') {
          if (c === '}' && top.state === 'keyOrEnd') { this.stack.pop(); this.valueDone(); continue }
          if (c !== '"') this.error()
          this.string = new ChapterStringDecoder(); this.stringRole = 'key'; continue
        }
        if (top.state === 'colon') { if (c !== ':') this.error(); top.state = 'value'; continue }
        if (top.state === 'comma') {
          if (c === '}') { this.stack.pop(); this.valueDone(); continue }
          if (c !== ',') this.error()
          top.state = 'key'; continue
        }
      } else {
        if (top.state === 'valueOrEnd' && c === ']') { this.stack.pop(); this.valueDone(); continue }
        if (top.state === 'comma') {
          if (c === ']') { this.stack.pop(); this.valueDone(); continue }
          if (c !== ',') this.error()
          top.state = 'value'; continue
        }
      }
      if (top.state !== 'value' && top.state !== 'valueOrEnd') this.error()
      this.startValue(c)
    }
    this.flush()
    return this.events
  }
  finish(): void {
    if (this.numberActive) {
      if (!['zero', 'int', 'fraction', 'expDigits'].includes(this.number)) this.error()
      this.numberActive = false; this.valueDone()
    }
    if (this.string || this.literal || this.stack.length || this.root !== 'done') this.error()
  }
}
