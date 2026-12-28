// Small RFC 4180 reader. Preserve whitespace in values and escaped newlines.
export function csvRows(text: string) {
  const rows: string[][] = []
  let row: string[] = [],
    field = '',
    quoted = false,
    closed = false
  const input = text.replace(/^\uFEFF/, '')
  for (let i = 0; i <= input.length; i++) {
    const ch = input[i]
    if (quoted) {
      if (ch === undefined) throw Error('CSV 的引号未闭合')
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"'
          i++
        } else {
          quoted = false
          closed = true
        }
      } else field += ch
    } else if (ch === ',' || ch === '\r' || ch === '\n' || ch === undefined) {
      if (ch !== ',' && !field && !row.length && !closed) continue
      row.push(field)
      field = ''
      closed = false
      if (ch !== ',') {
        rows.push(row)
        row = []
        if (ch === '\r' && input[i + 1] === '\n') i++
      }
    } else if (closed) throw Error('CSV 引号后只能是逗号或换行')
    else if (ch === '"') {
      if (field) throw Error('CSV 字段中的引号需要转义')
      quoted = true
    } else field += ch
  }
  const headers = rows.shift()?.map((h) => h.trim())
  if (!headers?.length || headers.includes('') || new Set(headers).size !== headers.length) throw Error('CSV 表头不能为空或重复')
  return rows.map((r, i) => {
    if (r.length !== headers.length) throw Error('CSV 第 ' + (i + 2) + ' 行的列数与表头不一致')
    return Object.fromEntries(headers.map((key, j) => [key, r[j]!]))
  })
}
export function testRows(source: string) {
  let rows: unknown
  try {
    rows = JSON.parse(source)
  } catch {
    throw Error('请检查 JSON 格式，数据应为对象数组')
  }
  if (!Array.isArray(rows) || !rows.length) throw Error('请填写至少一行测试数据')
  for (const [i, r] of rows.entries()) {
    if (r && typeof r === 'object' && !Array.isArray(r)) {
      for (const [key, value] of Object.entries(r)) {
        if (Number.isInteger(value) && !Number.isSafeInteger(value))
          throw Error('第 ' + (i + 1) + ' 行的 ' + key + ' 超出安全整数范围，请将原值用双引号包裹为字符串')
      }
    }
    if (
      !r ||
      Array.isArray(r) ||
      typeof r !== 'object' ||
      !Object.keys(r).length ||
      Object.entries(r).some(
        ([k, v]) =>
          !k.trim() || !['string', 'number', 'boolean'].includes(typeof v) || (typeof v === 'number' && !Number.isFinite(v)),
      )
    )
      throw Error('第 ' + (i + 1) + ' 行应为包含文本、数字或布尔值的对象')
  }
  if (new TextEncoder().encode(JSON.stringify(rows)).length > 512 * 1024) throw Error('数据不能超过 512 KB')
  return rows as Record<string, string | number | boolean>[]
}

// A damaged local draft must stay editable even when its data cannot be run.
export function rowCount(source?: string) {
  if (!source) return 1
  try {
    return testRows(source).length
  } catch {
    return 0
  }
}
export function editableRows(source?: string) {
  if (!source) return ''
  try {
    return JSON.stringify(testRows(source), null, 2)
  } catch {
    return source
  }
}
