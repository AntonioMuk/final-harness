/** `.env` parser compatible with Node's `util.parseEnv` for runtimes before Node 20.12. */

/**
 * Parse `.env` text into key/value pairs.
 * @param content - UTF-8 `.env` content.
 * @returns Parsed environment values keyed by variable name.
 */
export function parseEnv(content: string): Record<string, string> {
  const source = content.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n')
  const values: Record<string, string> = {}
  let index = 0
  const length = source.length
  const skipSpace = (): void => {
    while (index < length && /\s/u.test(source[index] as string)) index += 1
  }
  while (index < length) {
    skipSpace()
    if (index >= length) break
    const char = source[index] as string
    if (char === '#') {
      while (index < length && source[index] !== '\n') index += 1
      continue
    }
    let key = ''
    while (index < length && !/[\s=]/u.test(source[index] as string)) {
      key += source[index]
      index += 1
    }
    skipSpace()
    if (source[index] !== '=') {
      while (index < length && source[index] !== '\n') index += 1
      continue
    }
    index += 1
    skipSpace()
    let value = ''
    if (source[index] === "'" || source[index] === '"') {
      const quote = source[index] as string
      index += 1
      while (index < length) {
        const current = source[index] as string
        if (current === quote) { index += 1; break }
        if (quote === '"' && current === '\\' && index + 1 < length) {
          const escaped = source[index + 1] as string
          index += 2
          if (escaped === 'n') value += '\n'
          else if (escaped === 'r') value += '\r'
          else if (escaped === 't') value += '\t'
          else value += escaped
        } else {
          value += current
          index += 1
        }
      }
      while (index < length && source[index] !== '\n') index += 1
    } else {
      while (index < length && source[index] !== '\n') {
        const current = source[index] as string
        if (current === '#' && (index === 0 || /\s/u.test(source[index - 1] as string))) break
        value += current
        index += 1
      }
      value = value.trimEnd()
      while (index < length && source[index] !== '\n') index += 1
    }
    if (key !== '' && !key.startsWith('#')) values[key] = value
    if (source[index] === '\n') index += 1
  }
  return values
}
