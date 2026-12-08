/** Incrementally decodes the contents of one JSON string, including its closing quote.
 * Input is already UTF-8 decoded; push() never retains the input or the emitted text.
 * Offsets in the emitted text are JavaScript UTF-16 code units.
 */
export class ChapterStringDecoder {
  private state: 'text' | 'escape' | 'unicode' | 'done' = 'text'
  private hex = ''
  private pendingCR = false
  private readonly normalize: boolean

  constructor(normalizeNewlines = false) {
    this.normalize = normalizeNewlines
  }

  /** Return decoded output and the number of input code units consumed. */
  push(input: string): { text: string; consumed: number; done: boolean } {
    let output = ''
    let index = 0
    const emit = (character: string): void => {
      if (!this.normalize) {
        output += character
        return
      }
      if (this.pendingCR) {
        output += '\n'
        this.pendingCR = false
        if (character === '\n') return
      }
      if (character === '\r') this.pendingCR = true
      else output += character
    }
    while (index < input.length && this.state !== 'done') {
      const character = input[index++]
      if (this.state === 'unicode') {
        if (!/[0-9a-fA-F]/.test(character)) throw new Error('JSON Unicode 转义无效')
        this.hex += character
        if (this.hex.length === 4) {
          emit(String.fromCharCode(parseInt(this.hex, 16)))
          this.hex = ''
          this.state = 'text'
        }
      } else if (this.state === 'escape') {
        if (character === 'u') {
          this.state = 'unicode'
        } else {
          const escapes: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }
          if (!Object.hasOwn(escapes, character)) throw new Error('JSON 字符串转义无效')
          emit(escapes[character])
          this.state = 'text'
        }
      } else if (character === '"') {
        if (this.pendingCR) output += '\n'
        this.pendingCR = false
        this.state = 'done'
      } else if (character === '\\') {
        this.state = 'escape'
      } else {
        if (character.charCodeAt(0) < 0x20) throw new Error('JSON 字符串包含未转义控制字符')
        emit(character)
      }
    }
    return { text: output, consumed: index, done: this.state === 'done' }
  }

  finish(): void {
    if (this.state !== 'done') throw new Error('JSON 字符串被截断')
  }
}
