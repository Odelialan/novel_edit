'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react'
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

const TABLE_WIDTHS_COMMENT = 'novel-edit-table-widths'
const TABLE_WIDTHS_COMMENT_RE = new RegExp(`^\\s*<!--\\s*${TABLE_WIDTHS_COMMENT}:\\s*([0-9,\\s]+)\\s*-->\\s*$`, 'i')
const TABLE_COLUMN_MIN_WIDTH = 48
const TABLE_COLUMN_MAX_WIDTH = 500
const TABLE_CELL_HORIZONTAL_PADDING = 24

const clampColumnWidth = (width: number) => {
  if (!Number.isFinite(width)) return TABLE_COLUMN_MIN_WIDTH
  return Math.max(TABLE_COLUMN_MIN_WIDTH, Math.min(TABLE_COLUMN_MAX_WIDTH, Math.round(width)))
}

const parseTableWidthsComment = (line: string): number[] | null => {
  const match = line.match(TABLE_WIDTHS_COMMENT_RE)
  if (!match) return null
  const widths = match[1]
    .split(',')
    .map(item => Number.parseInt(item.trim(), 10))
    .filter(width => Number.isFinite(width))
    .map(clampColumnWidth)
  return widths.length > 0 ? widths : null
}

const serializeTableWidthsComment = (widths: number[]) => (
  `<!-- ${TABLE_WIDTHS_COMMENT}: ${widths.map(clampColumnWidth).join(',')} -->`
)

const isTableStart = (lines: string[], index: number) => (
  index + 1 < lines.length &&
  looksLikeTableRow(lines[index]) &&
  isTableSeparator(lines[index + 1])
)

const normalizeRowLength = (cells: string[], columnCount: number) => (
  Array.from({ length: columnCount }, (_, index) => cells[index] || '')
)

const estimateTextWidth = (text: string, isHeader = false) => {
  const trimmed = text.replace(/\s+/g, ' ').trim()
  if (!trimmed) return 0

  let width = 0
  for (const char of trimmed) {
    if (/[\u3400-\u9fff\uf900-\ufaff]/.test(char)) width += 15
    else if (/[A-Z]/.test(char)) width += 9
    else if (/[a-z0-9]/.test(char)) width += 8
    else if (/\s/.test(char)) width += 4
    else width += 10
  }

  return width + TABLE_CELL_HORIZONTAL_PADDING + (isHeader ? 8 : 0)
}

const estimateColumnWidths = (header: string[], rows: string[][], columnCount: number) => (
  Array.from({ length: columnCount }, (_, columnIndex) => {
    const headerWidth = estimateTextWidth(header[columnIndex] || '', true)
    const bodyWidth = rows.reduce(
      (maxWidth, row) => Math.max(maxWidth, estimateTextWidth(row[columnIndex] || '')),
      0
    )
    return clampColumnWidth(Math.max(headerWidth, bodyWidth, TABLE_COLUMN_MIN_WIDTH))
  })
)

const normalizeColumnWidths = (widths: number[] | undefined, columnCount: number, fallbackWidths: number[]) => (
  Array.from({ length: columnCount }, (_, index) => clampColumnWidth(widths?.[index] ?? fallbackWidths[index] ?? TABLE_COLUMN_MIN_WIDTH))
)

const fitColumnWidthsToContainer = (widths: number[], containerWidth: number | null) => {
  if (!containerWidth || containerWidth <= 0) return widths

  const availableWidth = Math.max(TABLE_COLUMN_MIN_WIDTH, Math.floor(containerWidth) - 2)
  const totalWidth = widths.reduce((sum, width) => sum + width, 0)
  if (totalWidth <= availableWidth) return widths

  const shrinkable = widths.map(width => Math.max(0, width - TABLE_COLUMN_MIN_WIDTH))
  const totalShrinkable = shrinkable.reduce((sum, width) => sum + width, 0)
  if (totalShrinkable <= 0) return widths

  const overflow = totalWidth - availableWidth
  const fitted = widths.map((width, index) => {
    const shrink = overflow * (shrinkable[index] / totalShrinkable)
    return Math.max(TABLE_COLUMN_MIN_WIDTH, Math.floor(width - shrink))
  })

  let fittedTotal = fitted.reduce((sum, width) => sum + width, 0)
  let index = fitted.length - 1
  while (fittedTotal > availableWidth && index >= 0) {
    const canShrink = fitted[index] - TABLE_COLUMN_MIN_WIDTH
    if (canShrink > 0) {
      const shrink = Math.min(canShrink, fittedTotal - availableWidth)
      fitted[index] -= shrink
      fittedTotal -= shrink
    }
    index -= 1
  }

  return fitted
}

const serializeTableBlockLines = (
  header: string[],
  rows: string[][],
  columnCount: number,
  columnWidths?: number[]
) => {
  const nextLines: string[] = []
  if (columnWidths?.length) {
    const fallbackWidths = estimateColumnWidths(header, rows, columnCount)
    nextLines.push(serializeTableWidthsComment(normalizeColumnWidths(columnWidths, columnCount, fallbackWidths)))
  }
  nextLines.push(serializeTableRow(normalizeRowLength(header, columnCount)))
  nextLines.push(makeSeparator(columnCount))
  rows.forEach(row => nextLines.push(serializeTableRow(normalizeRowLength(row, columnCount))))
  return nextLines
}

type TextBlock = { type: 'text', start: number, end: number, lines: string[] }
type TableBlock = { type: 'table', start: number, end: number, lines: string[], header: string[], separator: string[], rows: string[][], columnWidths?: number[] }
type Block = TextBlock | TableBlock

const parseBlocks = (markdown: string): Block[] => {
  const lines = normalizeLineEndings(markdown).split('\n')
  const blocks: Block[] = []
  let index = 0

  while (index < lines.length) {
    const widthComment = parseTableWidthsComment(lines[index])
    const tableStart = widthComment && isTableStart(lines, index + 1)
      ? index + 1
      : (isTableStart(lines, index) ? index : -1)

    if (tableStart >= 0) {
      const start = widthComment ? index : tableStart
      const tableLines = [lines[tableStart], lines[tableStart + 1]]
      index = tableStart + 2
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
        columnWidths: widthComment || undefined,
      })
      continue
    }

    const start = index
    const textLines: string[] = []
    while (
      index < lines.length &&
      !isTableStart(lines, index) &&
      !(parseTableWidthsComment(lines[index]) && isTableStart(lines, index + 1))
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
  }, [headingIdPrefix, onChange, startLineIndex])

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

// Auto-resize textarea that grows with content without scrollbars
function AutoResizeTextarea({ className, value, onChange, readOnly, resizeKey }: {
  className: string
  value: string
  onChange?: (e: React.ChangeEvent<HTMLTextAreaElement>) => void
  readOnly?: boolean
  resizeKey?: string | number
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const resize = useCallback(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [])
  useLayoutEffect(() => { resize() }, [value, resizeKey, resize])
  return (
    <textarea
      ref={ref}
      className={className}
      value={value}
      onChange={onChange}
      onInput={resize}
      readOnly={readOnly}
      rows={1}
      style={{
        overflow: 'hidden',
        overflowWrap: 'anywhere',
        resize: 'none',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      }}
    />
  )
}

function TableEditorBlock({ value, block, onChange, readOnly }: {
  value: string
  block: TableBlock
  onChange: (value: string) => void
  readOnly?: boolean
}) {
  const wrapperRef = useRef<HTMLDivElement>(null)
  const [containerWidth, setContainerWidth] = useState<number | null>(null)
  const [liveWidths, setLiveWidths] = useState<number[] | null>(null)

  const columnCount = useMemo(
    () => Math.max(block.header.length, block.separator.length, ...block.rows.map(row => row.length)),
    [block.header, block.rows, block.separator]
  )
  const autoWidths = useMemo(
    () => estimateColumnWidths(block.header, block.rows, columnCount),
    [block.header, block.rows, columnCount]
  )
  const persistedWidths = useMemo(
    () => block.columnWidths ? normalizeColumnWidths(block.columnWidths, columnCount, autoWidths) : null,
    [autoWidths, block.columnWidths, columnCount]
  )
  const desiredWidths = liveWidths || persistedWidths || autoWidths
  const displayWidths = useMemo(
    () => fitColumnWidthsToContainer(desiredWidths, containerWidth),
    [containerWidth, desiredWidths]
  )
  const tableWidth = displayWidths.reduce((sum, width) => sum + width, 0)
  const tableSignature = `${block.start}:${block.end}:${block.lines.join('\n')}:${block.columnWidths?.join(',') || ''}`

  useEffect(() => {
    setLiveWidths(null)
  }, [tableSignature])

  useLayoutEffect(() => {
    const element = wrapperRef.current
    if (!element) return

    const updateWidth = () => setContainerWidth(element.clientWidth)
    updateWidth()

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateWidth)
      return () => window.removeEventListener('resize', updateWidth)
    }

    const observer = new ResizeObserver(updateWidth)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const replaceCurrentTable = useCallback((nextLines: string[]) => {
    onChange(replaceBlock(value, block, nextLines))
  }, [block, onChange, value])

  const updateTableCell = useCallback((rowIndex: number, columnIndex: number, nextValue: string, isHeader = false) => {
    const header = [...block.header]
    const rows = block.rows.map(row => [...row])
    const nextColumnCount = Math.max(header.length, block.separator.length, ...rows.map(row => row.length), columnIndex + 1)

    while (header.length < nextColumnCount) header.push('')
    rows.forEach(row => {
      while (row.length < nextColumnCount) row.push('')
    })

    if (isHeader) {
      header[columnIndex] = nextValue
    } else {
      rows[rowIndex][columnIndex] = nextValue
    }

    const nextAutoWidths = estimateColumnWidths(header, rows, nextColumnCount)
    const nextWidths = block.columnWidths
      ? normalizeColumnWidths(block.columnWidths, nextColumnCount, nextAutoWidths)
      : undefined

    replaceCurrentTable(serializeTableBlockLines(header, rows, nextColumnCount, nextWidths))
  }, [block, replaceCurrentTable])

  const addTableRow = useCallback(() => {
    const rows = [
      ...block.rows.map(row => [...row]),
      Array.from({ length: columnCount }, () => ''),
    ]
    const nextWidths = block.columnWidths
      ? normalizeColumnWidths(block.columnWidths, columnCount, autoWidths)
      : undefined
    replaceCurrentTable(serializeTableBlockLines(block.header, rows, columnCount, nextWidths))
  }, [autoWidths, block, columnCount, replaceCurrentTable])

  const updateTableWidths = useCallback((nextWidths: number[]) => {
    const normalizedWidths = normalizeColumnWidths(nextWidths, columnCount, autoWidths)
    replaceCurrentTable(serializeTableBlockLines(block.header, block.rows, columnCount, normalizedWidths))
  }, [autoWidths, block.header, block.rows, columnCount, replaceCurrentTable])

  const startColumnResize = useCallback((event: React.MouseEvent<HTMLDivElement>, columnIndex: number) => {
    if (readOnly) return

    event.preventDefault()
    event.stopPropagation()

    const startX = event.clientX
    const startWidths = [...displayWidths]
    const startWidth = startWidths[columnIndex] || TABLE_COLUMN_MIN_WIDTH
    let latestWidths = startWidths
    const previousCursor = document.body.style.cursor
    const previousUserSelect = document.body.style.userSelect

    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    function cleanup() {
      document.body.style.cursor = previousCursor
      document.body.style.userSelect = previousUserSelect
      document.removeEventListener('mousemove', handleMove)
      document.removeEventListener('mouseup', handleUp)
    }

    function handleMove(moveEvent: globalThis.MouseEvent) {
      const nextWidth = clampColumnWidth(startWidth + moveEvent.clientX - startX)
      latestWidths = [...startWidths]
      latestWidths[columnIndex] = nextWidth
      setLiveWidths(latestWidths)
    }

    function handleUp() {
      cleanup()
      updateTableWidths(latestWidths)
    }

    document.addEventListener('mousemove', handleMove)
    document.addEventListener('mouseup', handleUp)
  }, [displayWidths, readOnly, updateTableWidths])

  return (
    <div ref={wrapperRef} className="my-5 rounded border border-slate-700">
      <table
        className="border-collapse bg-[#202327] text-slate-100"
        style={{ tableLayout: 'fixed', width: tableWidth }}
      >
        <colgroup>
          {displayWidths.map((width, columnIndex) => (
            <col key={columnIndex} style={{ width }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {Array.from({ length: columnCount }).map((_, columnIndex) => {
              const width = displayWidths[columnIndex] || TABLE_COLUMN_MIN_WIDTH
              return (
                <th
                  key={columnIndex}
                  className="relative border border-slate-700 bg-[#273241] p-0 align-top"
                  style={{ maxWidth: TABLE_COLUMN_MAX_WIDTH, width }}
                >
                  <AutoResizeTextarea
                    className="block min-h-0 w-full min-w-0 border-0 bg-transparent px-3 py-2 font-semibold leading-6 text-sky-200 outline-none focus:bg-[#1b2b3a]"
                    value={block.header[columnIndex] || ''}
                    onChange={event => updateTableCell(0, columnIndex, event.target.value, true)}
                    readOnly={readOnly}
                    resizeKey={width}
                  />
                  {!readOnly && (
                    <div
                      className="absolute right-0 top-0 z-10 h-full w-2 cursor-col-resize border-r border-transparent hover:border-sky-400"
                      onMouseDown={event => startColumnResize(event, columnIndex)}
                      title="拖拽调整列宽"
                    />
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {Array.from({ length: columnCount }).map((_, columnIndex) => {
                const width = displayWidths[columnIndex] || TABLE_COLUMN_MIN_WIDTH
                return (
                  <td
                    key={columnIndex}
                    className="border border-slate-700 p-0 align-top"
                    style={{ maxWidth: TABLE_COLUMN_MAX_WIDTH, width }}
                  >
                    <AutoResizeTextarea
                      className="block min-h-0 w-full min-w-0 border-0 bg-transparent px-3 py-2 leading-6 text-slate-100 outline-none focus:bg-[#26313a]"
                      value={row[columnIndex] || ''}
                      onChange={event => updateTableCell(rowIndex, columnIndex, event.target.value)}
                      readOnly={readOnly}
                      resizeKey={width}
                    />
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {!readOnly && (
        <button
          type="button"
          className="w-full border-t border-slate-700 bg-[#24282d] px-3 py-2 text-left text-xs text-sky-300 hover:bg-[#2b3138]"
          onClick={addTableRow}
        >
          + 娣诲姞琛ㄦ牸琛?        </button>
      )}
    </div>
  )
}

export default function MarkdownRichEditor({ value, onChange, readOnly = false, headingIdPrefix }: MarkdownRichEditorProps) {
  const blocks = useMemo(() => parseBlocks(value), [value])

  const updateTextBlock = (block: TextBlock, nextValue: string) => {
    onChange(replaceBlock(value, block, normalizeLineEndings(nextValue).split('\n')))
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
            return (
              <TableEditorBlock
                key={blockIndex}
                value={value}
                block={block}
                onChange={onChange}
                readOnly={readOnly}
              />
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
