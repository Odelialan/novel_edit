'use client'

import { ChangeEvent, MouseEvent, useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { Empty } from 'antd'

type MarkdownRichEditorProps = {
  value: string
  onChange: (value: string) => void
  readOnly?: boolean
  headingIdPrefix?: string
}

const normalizeLineEndings = (text: string) => text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')

const isTableSeparator = (line: string) => {
  const trimmed = line.trim()
  if (!trimmed.includes('|')) return false
  const cells = splitTableRow(trimmed)
  return cells.length > 1 && cells.every(cell => /^:?-{3,}:?$/.test(cell.trim()))
}

const looksLikeTableRow = (line: string) => {
  const trimmed = line.trim()
  return trimmed.startsWith('|') && trimmed.endsWith('|') && splitTableRow(trimmed).length > 1
}

const splitTableRow = (line: string) => {
  const trimmed = line.trim()
  const body = trimmed.replace(/^\|/, '').replace(/\|$/, '')
  return body.split('|').map(cell => cell.trim())
}

const serializeTableRow = (cells: string[]) => `| ${cells.map(cell => cell.replace(/\n/g, ' ').trim()).join(' | ')} |`

const makeSeparator = (columnCount: number) => `| ${Array.from({ length: columnCount }, () => '---').join(' | ')} |`

type TextBlock = { type: 'text', start: number, end: number, lines: string[] }
type TableBlock = { type: 'table', start: number, end: number, lines: string[], header: string[], separator: string[], rows: string[][] }
type Block = TextBlock | TableBlock

const parseBlocks = (markdown: string): Block[] => {
  const lines = normalizeLineEndings(markdown).split('\n')
  const blocks: Block[] = []
  let index = 0

  while (index < lines.length) {
    if (
      index + 1 < lines.length &&
      looksLikeTableRow(lines[index]) &&
      isTableSeparator(lines[index + 1])
    ) {
      const start = index
      const tableLines = [lines[index], lines[index + 1]]
      index += 2
      while (index < lines.length && looksLikeTableRow(lines[index])) {
        tableLines.push(lines[index])
        index += 1
      }
      blocks.push({
        type: 'table',
        start,
        end: index - 1,
        lines: tableLines,
        header: splitTableRow(tableLines[0]),
        separator: splitTableRow(tableLines[1]),
        rows: tableLines.slice(2).map(splitTableRow),
      })
      continue
    }

    const start = index
    const textLines: string[] = []
    while (
      index < lines.length &&
      !(
        index + 1 < lines.length &&
        looksLikeTableRow(lines[index]) &&
        isTableSeparator(lines[index + 1])
      )
    ) {
      textLines.push(lines[index])
      index += 1
    }
    blocks.push({ type: 'text', start, end: index - 1, lines: textLines })
  }

  return blocks
}

const replaceBlock = (value: string, block: Block, nextLines: string[]) => {
  const lines = normalizeLineEndings(value).split('\n')
  lines.splice(block.start, block.end - block.start + 1, ...nextLines)
  return lines.join('\n')
}

type LineType = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'h7' | 'h8' | 'h9' | 'li' | 'empty' | 'plain'
function classifyLine(text: string): { type: LineType, level?: number, cleanText: string } {
  if (!text.trim()) return { type: 'empty', cleanText: text }
  const match = text.match(/^(#{1,9})\s+(.*)/)
  if (match) {
    const level = match[1].length
    return { type: `h${level}` as LineType, level, cleanText: match[2] }
  }
  if (/^[ \t]*([-*+]|\d+\.) /.test(text)) return { type: 'li', cleanText: text }
  return { type: 'plain', cleanText: text }
}

const BASE = 'box-sizing:border-box;min-height:1.75em;display:block;white-space:pre-wrap;word-break:break-all;'
const LINE_STYLE: Record<string, string> = {
  h1: BASE + 'font-size:2em;font-weight:700;line-height:1.4;margin:14px 0 4px;color:#f1f5f9;',
  h2: BASE + 'font-size:1.6em;font-weight:700;line-height:1.4;margin:12px 0 3px;color:#f1f5f9;',
  h3: BASE + 'font-size:1.35em;font-weight:700;line-height:1.4;margin:10px 0 2px;color:#f1f5f9;',
  h4: BASE + 'font-size:1.15em;font-weight:700;line-height:1.75;color:#f1f5f9;margin:0;',
  h5: BASE + 'font-size:1.05em;font-weight:700;line-height:1.75;color:#f1f5f9;margin:0;',
  h6: BASE + 'font-size:1em;font-weight:700;line-height:1.75;color:#f1f5f9;margin:0;',
  h7: BASE + 'font-size:1em;font-weight:700;line-height:1.75;color:#cbd5e1;margin:0;',
  h8: BASE + 'font-size:1em;font-weight:700;line-height:1.75;color:#cbd5e1;margin:0;',
  h9: BASE + 'font-size:1em;font-weight:700;line-height:1.75;color:#cbd5e1;margin:0;',
  li: BASE + 'padding-left:20px;line-height:1.75;color:#e2e8f0;font-size:1em;font-weight:normal;margin:0;',
  plain: BASE + 'line-height:1.75;color:#e2e8f0;font-size:1em;font-weight:normal;margin:0;',
  empty: BASE + 'line-height:1.75;color:#e2e8f0;font-size:1em;font-weight:normal;margin:0;',
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function md2html(md: string, headingIdPrefix?: string, startLineIndex: number = 0): string {
  const lines = (md || '').split('\n')
  return lines.map((line, localIndex) => {
    const globalIndex = startLineIndex + localIndex
    const { type, cleanText, level } = classifyLine(line)
    const style = LINE_STYLE[type] || LINE_STYLE['plain']
    const attr = level ? ` data-level="${level}"` : ''
    const idAttr = (level && headingIdPrefix) ? ` id="${headingIdPrefix}-${globalIndex}"` : ''
    if (!cleanText.trim()) return `<div style="${style}"${attr}${idAttr}><br></div>`
    return `<div style="${style}"${attr}${idAttr}>${esc(cleanText)}</div>`
  }).join('')
}

function restyleAll(container: HTMLElement, headingIdPrefix?: string, startLineIndex: number = 0) {
  let localIndex = 0
  container.childNodes.forEach(node => {
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as HTMLElement
    if (el.tagName !== 'DIV') return
    const text = (el.textContent || '').replace(/\n$/, '')
    const levelAttr = el.getAttribute('data-level')
    const { type: parsedType, level: parsedLevel } = classifyLine(text)

    let type = parsedType
    if (levelAttr && !parsedLevel) {
      type = `h${levelAttr}` as LineType
    }

    el.setAttribute('style', LINE_STYLE[type] || LINE_STYLE['plain'])

    if (headingIdPrefix) {
      const globalIndex = startLineIndex + localIndex
      if (type.startsWith('h') && type !== 'h7' && type !== 'h8' && type !== 'h9') {
        el.id = `${headingIdPrefix}-${globalIndex}`
      } else {
        el.removeAttribute('id')
      }
    }

    localIndex++
  })
}

function el2md(container: HTMLElement): string {
  const lines: string[] = []
  container.childNodes.forEach(node => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent || ''
      if (t) lines.push(t)
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement
      if (el.tagName === 'BR') { lines.push(''); return }
      if (el.tagName === 'DIV') {
        const inner = el.innerHTML
        if (inner === '' || inner === '<br>') { lines.push(''); return }
        const text = (el.textContent || '').replace(/\n$/, '')
        const levelAttr = el.getAttribute('data-level')
        const { level: parsedLevel } = classifyLine(text)

        if (levelAttr && !parsedLevel) {
          lines.push(Array(Number(levelAttr)).fill('#').join('') + ' ' + text)
        } else {
          lines.push(text)
        }
      }
    }
  })
  return lines.join('\n')
}

function TextEditorBlock({ value, onChange, readOnly, headingIdPrefix, startLineIndex = 0 }: { value: string, onChange: (val: string) => void, readOnly?: boolean, headingIdPrefix?: string, startLineIndex?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const lastMd = useRef(value)
  const isComposing = useRef(false)

  useEffect(() => {
    if (!ref.current) return
    ref.current.innerHTML = md2html(value || '', headingIdPrefix, startLineIndex)
    lastMd.current = value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!ref.current) return
    if (value === lastMd.current) return
    ref.current.innerHTML = md2html(value || '', headingIdPrefix, startLineIndex)
    lastMd.current = value
  }, [value, headingIdPrefix, startLineIndex])

  const handleInput = useCallback(() => {
    if (!ref.current || isComposing.current) return
    requestAnimationFrame(() => { if (ref.current) restyleAll(ref.current, headingIdPrefix, startLineIndex) })
    const md = el2md(ref.current)
    lastMd.current = md
    onChange(md)
  }, [onChange])

  const handleCompositionStart = useCallback(() => { isComposing.current = true }, [])
  const handleCompositionEnd = useCallback(() => {
    isComposing.current = false
    handleInput()
  }, [handleInput])

  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    e.preventDefault()
    const text = e.clipboardData.getData('text/plain')
    if (text) document.execCommand('insertText', false, text)
  }, [])

  return (
    <div
      ref={ref}
      contentEditable={!readOnly}
      suppressContentEditableWarning
      onInput={handleInput}
      onCompositionStart={handleCompositionStart}
      onCompositionEnd={handleCompositionEnd}
      onPaste={handlePaste}
      className="outline-none"
      style={{ cursor: readOnly ? 'default' : 'text', userSelect: 'text' }}
    />
  )
}

export default function MarkdownRichEditor({ value, onChange, readOnly = false, headingIdPrefix }: MarkdownRichEditorProps) {
  const blocks = useMemo(() => parseBlocks(value), [value])
  const [columnWidths, setColumnWidths] = useState<Record<string, number[]>>({})

  const tableKey = (block: TableBlock, blockIndex: number) => `${block.start}-${block.end}-${blockIndex}`

  const updateTextBlock = (block: TextBlock, nextValue: string) => {
    onChange(replaceBlock(value, block, normalizeLineEndings(nextValue).split('\n')))
  }

  const updateTableCell = (block: TableBlock, rowIndex: number, columnIndex: number, nextValue: string, isHeader = false) => {
    const header = [...block.header]
    const rows = block.rows.map(row => [...row])
    const columnCount = Math.max(header.length, block.separator.length, ...rows.map(row => row.length), columnIndex + 1)

    while (header.length < columnCount) header.push('')
    rows.forEach(row => {
      while (row.length < columnCount) row.push('')
    })

    if (isHeader) {
      header[columnIndex] = nextValue
    } else {
      rows[rowIndex][columnIndex] = nextValue
    }

    const nextLines = [
      serializeTableRow(header),
      makeSeparator(columnCount),
      ...rows.map(row => serializeTableRow(row)),
    ]
    onChange(replaceBlock(value, block, nextLines))
  }

  const addTableRow = (block: TableBlock) => {
    const columnCount = Math.max(block.header.length, block.separator.length, ...block.rows.map(row => row.length))
    const nextLines = [
      serializeTableRow(block.header),
      makeSeparator(columnCount),
      ...block.rows.map(row => serializeTableRow(row)),
      serializeTableRow(Array.from({ length: columnCount }, () => '')),
    ]
    onChange(replaceBlock(value, block, nextLines))
  }

  const startColumnResize = (
    event: MouseEvent<HTMLDivElement>,
    key: string,
    columnIndex: number,
    currentWidths: number[]
  ) => {
    if (readOnly) return
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startWidth = currentWidths[columnIndex] || 180

    const handleMove = (moveEvent: globalThis.MouseEvent) => {
      const nextWidth = Math.max(80, startWidth + moveEvent.clientX - startX)
      setColumnWidths(prev => {
        const next = [...(prev[key] || currentWidths)]
        next[columnIndex] = nextWidth
        return { ...prev, [key]: next }
      })
    }

    const handleUp = () => {
      document.removeEventListener('mousemove', handleMove)
      document.removeEventListener('mouseup', handleUp)
    }

    document.addEventListener('mousemove', handleMove)
    document.addEventListener('mouseup', handleUp)
  }

  if (!value.trim()) {
    return (
      <div className="h-full bg-[#1f1f1f] p-8">
        <Empty description="暂无内容" />
      </div>
    )
  }

  return (
    <div className="h-full overflow-auto bg-[#1f1f1f] px-8 py-6 text-sm">
      <div className="mx-auto max-w-5xl space-y-3">
        {blocks.map((block, blockIndex) => {
          if (block.type === 'table') {
            const columnCount = Math.max(block.header.length, block.separator.length, ...block.rows.map(row => row.length))
            const key = tableKey(block, blockIndex)
            const widths = columnWidths[key] || Array.from({ length: columnCount }, () => Math.max(160, Math.floor(900 / columnCount)))
            return (
              <div key={blockIndex} className="my-5 overflow-x-auto rounded border border-slate-700">
                <table className="border-collapse bg-[#202327] text-slate-100" style={{ tableLayout: 'fixed', width: widths.reduce((sum, width) => sum + width, 0) }}>
                  <colgroup>
                    {widths.map((width, columnIndex) => (
                      <col key={columnIndex} style={{ width }} />
                    ))}
                  </colgroup>
                  <thead>
                    <tr>
                      {Array.from({ length: columnCount }).map((_, columnIndex) => (
                        <th key={columnIndex} className="relative border border-slate-700 bg-[#273241] p-0 align-top">
                          <textarea
                            className="block min-h-11 w-full resize-y bg-transparent px-3 py-2 font-semibold text-sky-200 outline-none focus:bg-[#1b2b3a]"
                            value={block.header[columnIndex] || ''}
                            onChange={event => updateTableCell(block, 0, columnIndex, event.target.value, true)}
                            readOnly={readOnly}
                          />
                          {!readOnly && columnIndex < columnCount - 1 && (
                            <div
                              className="absolute right-0 top-0 h-full w-2 cursor-col-resize border-r border-sky-500/0 hover:border-sky-400"
                              onMouseDown={event => startColumnResize(event, key, columnIndex, widths)}
                              title="拖拽调整列宽"
                            />
                          )}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {Array.from({ length: columnCount }).map((_, columnIndex) => (
                          <td key={columnIndex} className="border border-slate-700 p-0 align-top">
                            <textarea
                              className="block min-h-12 w-full resize-y bg-transparent px-3 py-2 leading-6 text-slate-100 outline-none focus:bg-[#26313a]"
                              value={row[columnIndex] || ''}
                              onChange={event => updateTableCell(block, rowIndex, columnIndex, event.target.value)}
                              readOnly={readOnly}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!readOnly && (
                  <button
                    type="button"
                    className="w-full border-t border-slate-700 bg-[#24282d] px-3 py-2 text-left text-xs text-sky-300 hover:bg-[#2b3138]"
                    onClick={() => addTableRow(block)}
                  >
                    + 添加表格行
                  </button>
                )}
              </div>
            )
          }

          return (
            <TextEditorBlock
              key={blockIndex}
              value={block.lines.join('\n')}
              onChange={(val) => updateTextBlock(block, val)}
              readOnly={readOnly}
              headingIdPrefix={headingIdPrefix}
              startLineIndex={block.start}
            />
          )
        })}
      </div>
    </div>
  )
}
