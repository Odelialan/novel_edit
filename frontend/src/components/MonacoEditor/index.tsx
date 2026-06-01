'use client'

import { useRef, useState, useEffect, useCallback } from 'react'
import Cookies from 'js-cookie'
import { Card, Button, Space, Spin, App, Segmented, Select } from 'antd'
import { SaveOutlined, BulbOutlined, HighlightOutlined, EditOutlined } from '@ant-design/icons'
import dynamic from 'next/dynamic'
import MarkdownRichEditor from '../MarkdownRichEditor'

// 动态导入Monaco编辑器以避免SSR问题
const MonacoEditor = dynamic(() => import('@monaco-editor/react'), {
  ssr: false,
  loading: () => <Spin size="large" />
})

interface MonacoEditorProps {
  value: string
  onChange: (value: string) => void
  onSave?: (currentValue?: string) => void | Promise<void> | boolean | Promise<boolean>
  novelId: string
  chapterId?: string
  language?: string
  theme?: string
  readOnly?: boolean
  showSaveButton?: boolean
  onExposeEditorApi?: (api: {
    getSelectedText: () => string
    replaceSelection: (text: string) => void
    insertAtCursor: (text: string) => void
  }) => void
}

export default function MonacoEditorComponent({
  value,
  onChange,
  onSave,
  novelId,
  chapterId: _chapterId,
  language = 'markdown',
  theme = 'vs-dark',
  readOnly = false,
  showSaveButton = true,
  onExposeEditorApi
}: MonacoEditorProps) {
  const { message } = App.useApp()
  const [isSaving, setIsSaving] = useState(false)
  const [isAIExpanding, setIsAIExpanding] = useState(false)
  const [isAIPolishing, setIsAIPolishing] = useState(false)
  const [isAISummarizing, setIsAISummarizing] = useState(false)
  const [editorMode, setEditorMode] = useState<'rich' | 'source'>('rich')
  const editorRef = useRef<any>(null)
  const richEditorHostRef = useRef<HTMLDivElement>(null)
  const lastSelectedNode = useRef<Node | null>(null)
  const lastSelectionRange = useRef<Range | null>(null)

  const isInsideRichEditor = useCallback((node: Node | null) => {
    const root = richEditorHostRef.current
    return !!(root && node && root.contains(node))
  }, [])

  const getElementFromNode = useCallback((node: Node | null): Element | null => {
    if (!node) return null
    if (node.nodeType === Node.ELEMENT_NODE) return node as Element
    return node.parentElement
  }, [])

  const getContentEditableFromNode = useCallback((node: Node | null): HTMLElement | null => {
    const element = getElementFromNode(node)
    const contentEditable = element?.closest('[contenteditable="true"]')
    if (!(contentEditable instanceof HTMLElement)) return null
    return isInsideRichEditor(contentEditable) ? contentEditable : null
  }, [getElementFromNode, isInsideRichEditor])

  const getLineElementFromNode = useCallback((node: Node | null): HTMLElement | null => {
    const contentEditable = getContentEditableFromNode(node)
    const element = getElementFromNode(node)
    if (!contentEditable || !element) return null

    let current: Element | null = element
    while (current && current.parentElement !== contentEditable) {
      current = current.parentElement
    }

    if (current instanceof HTMLElement && current.tagName === 'DIV') {
      return current
    }
    return null
  }, [getContentEditableFromNode, getElementFromNode])

  useEffect(() => {
    const handleSelectionChange = () => {
      const sel = window.getSelection()
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0)
        const node = sel.focusNode || range.endContainer || range.startContainer
        if (getContentEditableFromNode(node)) {
          lastSelectedNode.current = node
          lastSelectionRange.current = range.cloneRange()
        }
      }
    }
    document.addEventListener('selectionchange', handleSelectionChange)
    return () => document.removeEventListener('selectionchange', handleSelectionChange)
  }, [getContentEditableFromNode])

  const getHeadingTargetLines = useCallback((): HTMLElement[] => {
    const root = richEditorHostRef.current
    if (!root) return []

    const selection = window.getSelection()
    let range: Range | null = null

    if (selection && selection.rangeCount > 0) {
      const currentRange = selection.getRangeAt(0)
      if (
        isInsideRichEditor(selection.anchorNode) ||
        isInsideRichEditor(selection.focusNode) ||
        isInsideRichEditor(currentRange.commonAncestorContainer)
      ) {
        range = currentRange
      }
    }

    if (!range && lastSelectionRange.current) {
      const savedRange = lastSelectionRange.current
      if (
        isInsideRichEditor(savedRange.startContainer) ||
        isInsideRichEditor(savedRange.endContainer) ||
        isInsideRichEditor(savedRange.commonAncestorContainer)
      ) {
        range = savedRange
      }
    }

    const lineDivs: HTMLElement[] = []
    if (range && !range.collapsed) {
      root.querySelectorAll('[contenteditable="true"]').forEach(contentEditable => {
        Array.from(contentEditable.children).forEach(child => {
          if (!(child instanceof HTMLElement) || child.tagName !== 'DIV') return
          try {
            if (range?.intersectsNode(child)) lineDivs.push(child)
          } catch {
            // Stale selection nodes can be detached after React updates the editor.
          }
        })
      })
    }

    if (lineDivs.length > 0) return lineDivs

    const fallbackNode = lastSelectedNode.current || range?.startContainer || null
    const lineDiv = getLineElementFromNode(fallbackNode)
    return lineDiv ? [lineDiv] : []
  }, [getLineElementFromNode, isInsideRichEditor])

  const applyHeadingToLines = useCallback((lineDivs: HTMLElement[], level: number) => {
    const usePlaceholderForEmptyLine = lineDivs.length === 1

    lineDivs.forEach(lineDiv => {
      let text = (lineDiv.textContent || '').replace(/\n$/, '')
      text = text.replace(/^#{1,9}\s+/, '') // Remove existing heading hashes if typed manually

      if (!text.trim() && !usePlaceholderForEmptyLine) return

      lineDiv.textContent = text || (level > 0 ? '标题' : '')
      if (level > 0) {
        lineDiv.setAttribute('data-level', String(level))
      } else {
        lineDiv.removeAttribute('data-level')
      }
    })

    const editedContainers = new Set<HTMLElement>()
    lineDivs.forEach(lineDiv => {
      const contentEditable = lineDiv.parentElement
      if (contentEditable instanceof HTMLElement && contentEditable.getAttribute('contenteditable') === 'true') {
        editedContainers.add(contentEditable)
      }
    })
    editedContainers.forEach(contentEditable => {
      contentEditable.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const selection = window.getSelection()
    const nextRange = document.createRange()
    nextRange.setStartBefore(lineDivs[0])
    nextRange.setEndAfter(lineDivs[lineDivs.length - 1])
    selection?.removeAllRanges()
    selection?.addRange(nextRange)
    lastSelectedNode.current = lineDivs[lineDivs.length - 1]
    lastSelectionRange.current = nextRange.cloneRange()
  }, [])

  const handleSetHeading = (level: number) => {
    if (readOnly) return

    const selectedLineDivs = getHeadingTargetLines()
    if (selectedLineDivs.length > 0) {
      applyHeadingToLines(selectedLineDivs, level)
      return
    }

    let node = lastSelectedNode.current
    if (!node) {
      message.warning('请先在编辑器中点击或选择要设置为标题的文字')
      return
    }
    if (node.nodeType === Node.TEXT_NODE) node = node.parentNode as Node
    if (!(node instanceof Element)) return
    const lineDiv = node.closest('div[style*="box-sizing"]')
    if (!lineDiv) return

    let text = lineDiv.textContent || ''
    text = text.replace(/^#{1,9}\s+/, '') // Remove existing heading hashes if typed manually

    lineDiv.textContent = text || (level > 0 ? '标题' : '')
    if (level > 0) {
      lineDiv.setAttribute('data-level', String(level))
    } else {
      lineDiv.removeAttribute('data-level')
    }

    const ce = lineDiv.closest('[contenteditable="true"]')
    if (ce) {
      ce.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }

  const normalizeLineEndings = (text: string) => text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const canUseRichMode = language === 'markdown'
  const activeEditorMode = canUseRichMode ? editorMode : 'source'

  const handleEditorDidMount = (editor: any) => {
    editorRef.current = editor
    editor.getModel()?.setEOL?.(0)
    // 设置编辑器选项
    editor.updateOptions({
      minimap: { enabled: true },
      wordWrap: 'on',
      lineNumbers: 'on',
      fontSize: 14,
      fontFamily: 'Consolas, "Courier New", monospace',
      automaticLayout: true,
      scrollBeyondLastLine: false,
      folding: true,
      lineDecorationsWidth: 10,
      lineNumbersMinChars: 3,
      scrollbar: {
        vertical: 'auto',
        horizontal: 'auto',
        verticalScrollbarSize: 12,
        horizontalScrollbarSize: 12,
        useShadows: true,
        verticalHasArrows: false,
        horizontalHasArrows: false,
        verticalSliderSize: 12,
        horizontalSliderSize: 12,
        arrowSize: 11,
        verticalSliderHasArrows: false,
        horizontalSliderHasArrows: false,
      },
    })

    if (onExposeEditorApi) {
      const api = {
        getSelectedText: () => {
          const sel = editor.getSelection()
          return sel ? editor.getModel()?.getValueInRange(sel) || '' : ''
        },
        replaceSelection: (text: string) => {
          const sel = editor.getSelection()
          if (sel) editor.executeEdits('replace-selection', [{ range: sel, text }])
        },
        insertAtCursor: (text: string) => {
          const pos = editor.getPosition()
          if (pos) editor.executeEdits('insert-at-cursor', [{ range: { startLineNumber: pos.lineNumber, startColumn: pos.column, endLineNumber: pos.lineNumber, endColumn: pos.column }, text }])
        }
      }
      onExposeEditorApi(api)
    }
  }

  const handleSave = async () => {
    if (!onSave) return

    if (!value.trim()) {
      message.warning('内容不能为空')
      return
    }

    setIsSaving(true)
    try {
      const currentValue = normalizeLineEndings(
        activeEditorMode === 'source' ? (editorRef.current?.getValue?.() ?? value) : value
      )
      if (currentValue !== value) {
        onChange(currentValue)
      }
      const saved = await onSave(currentValue)
      if (saved !== false) {
        message.success('保存成功')
      }
    } catch (_error) {
      message.error('保存失败')
    } finally {
      setIsSaving(false)
    }
  }

  const handleAIExpand = async () => {
    const model = editorRef.current
    const selection = model?.getSelection && model.getSelection()
    const selectedText = selection ? model.getModel()?.getValueInRange(selection) : ''
    const base = (selectedText && selectedText.trim()) ? selectedText : value.slice(-500)
    if (!base.trim()) { message.warning('请选择或输入一些内容作为扩写基础'); return }

    setIsAIExpanding(true)
    try {
      // 读取提示词（小说级优先，回退全局）
      let promptTemplate = '请根据以下内容进行创意扩写，保持原有的风格和情节连贯性'
      try {
        const commonHeaders = { 'Authorization': `Bearer ${Cookies.get('auth_token') || ''}` }
        let r = await fetch(`/api/utils/prompts?scope=novel&novel_id=${encodeURIComponent(novelId)}`, { headers: commonHeaders })
        if (r.ok) {
          const j = await r.json()
          if (j.ok) {
            const t = (selectedText ? j.data?.prompts?.expand?.sentence : j.data?.prompts?.expand?.paragraph)
            promptTemplate = t || promptTemplate
          }
        }
        if (!promptTemplate) {
          r = await fetch('/api/utils/prompts?scope=global', { headers: commonHeaders })
          if (r.ok) {
            const j = await r.json()
            if (j.ok) {
              const t = (selectedText ? j.data?.prompts?.expand?.sentence : j.data?.prompts?.expand?.paragraph)
              promptTemplate = t || promptTemplate
            }
          }
        }
      } catch {}

      // 占位符最小化替换，避免未解析占位符进入模型
      const appliedTemplate = (promptTemplate || '')
        .split('{ORIGINAL_PARAGRAPH}').join(base)
        .split('{ORIGINAL_TEXT}').join(base)
        .split('{STYLE}').join('默认')
        .split('{novel_type}').join('（自动生成）')
        .split('{outline}').join('（自动生成）')
        .split('{plot}').join('（自动生成）')
        .split('{character_design}').join('（自动生成）')
        .split('{main_characters_profile}').join('（自动生成）')
        .split('{SHORT/ MID/ LONG}').join('（自动生成）')

      const response = await fetch('/api/ai/expand', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${Cookies.get('auth_token') || ''}`
        },
        body: JSON.stringify({
          novel_id: novelId,
          prompt_template: appliedTemplate,
          input_summary: base,
          style: 'default',
          max_tokens: 1000
        })
      })

      if (response.ok) {
        const result = await response.json()
        if (result.ok && result.data?.result_text) {
          const modelInstance = editorRef.current
          const currentSelection = modelInstance?.getSelection && modelInstance.getSelection()
          if (currentSelection && selectedText) {
            modelInstance.executeEdits('ai-expand-replace', [{ range: currentSelection, text: result.data.result_text }])
          } else {
            const currentPosition = modelInstance?.getPosition()
            if (currentPosition) {
              const range = { startLineNumber: currentPosition.lineNumber, startColumn: currentPosition.column, endLineNumber: currentPosition.lineNumber, endColumn: currentPosition.column }
              modelInstance.executeEdits('ai-expand-insert', [{ range, text: '\n\n' + result.data.result_text }])
            }
          }
          message.success('AI扩写完成')
        } else {
          message.error('AI扩写失败')
        }
      } else {
        message.error('AI服务暂时不可用')
      }
    } catch (_error) {
      message.error('AI扩写失败')
    } finally {
      setIsAIExpanding(false)
    }
  }

  const handleAIPolish = async () => {
    const model = editorRef.current
    const selection = model?.getSelection && model.getSelection()
    const selectedText = selection ? model.getModel()?.getValueInRange(selection) : ''
    if (!selectedText?.trim()) { message.warning('请选择需要润色的文本'); return }
    setIsAIPolishing(true)
    try {
      const response = await fetch('/api/ai/polish', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${Cookies.get('auth_token') || ''}` },
        body: JSON.stringify({ novel_id: novelId, text: selectedText, preserve_content: true, style: 'default', mode: 'paragraph' })
      })
      if (response.ok) {
        const result = await response.json()
        if (result.ok && result.data?.result_text) {
          model?.executeEdits('ai-polish', [{ range: selection, text: result.data.result_text }])
          message.success('润色完成')
        } else message.error('润色失败')
      } else message.error('AI服务暂时不可用')
    } catch {
      message.error('润色失败')
    } finally { setIsAIPolishing(false) }
  }

  const handleAISummarize = async () => {
    const model = editorRef.current
    const selection = model?.getSelection && model.getSelection()
    const selectedText = selection ? model.getModel()?.getValueInRange(selection) : ''
    const text = (selectedText && selectedText.trim()) ? selectedText : value
    if (!text.trim()) { message.warning('请选择或输入文本用于总结'); return }
    setIsAISummarizing(true)
    try {
      // 读取总结模板
      let tpl = '请生成3句以内的概要，突出核心信息与推进点。'
      try {
        const h = { 'Authorization': `Bearer ${Cookies.get('auth_token') || ''}` }
        let r = await fetch(`/api/utils/prompts?scope=novel&novel_id=${encodeURIComponent(novelId)}`, { headers: h })
        if (r.ok) { const j = await r.json(); if (j.ok) tpl = j.data?.prompts?.summarize || tpl }
        if (!tpl) { r = await fetch('/api/utils/prompts?scope=global', { headers: h }); if (r.ok) { const j = await r.json(); if (j.ok) tpl = j.data?.prompts?.summarize || tpl } }
      } catch {}
      const response = await fetch('/api/ai/summarize', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${Cookies.get('auth_token') || ''}` },
        body: JSON.stringify({ text: `${tpl}\n\n${text}`, max_sentences: 3 })
      })
      if (response.ok) {
        const result = await response.json()
        if (result.ok && result.data?.result_summary) {
          const pos = model?.getPosition()
          if (pos) {
            const range = { startLineNumber: pos.lineNumber, startColumn: pos.column, endLineNumber: pos.lineNumber, endColumn: pos.column }
            model?.executeEdits('ai-summarize', [{ range, text: `\n\n【概要】${result.data.result_summary}\n` }])
          }
          message.success('总结完成')
        } else message.error('总结失败')
      } else message.error('AI服务暂时不可用')
    } catch {
      message.error('总结失败')
    } finally { setIsAISummarizing(false) }
  }

  return (
    <Card
      title={
        <Space>
          <span>章节编辑器</span>
          {activeEditorMode === 'rich' && (
            <Space.Compact size="small">
              <Button onClick={() => handleSetHeading(0)}>正文</Button>
              <Button onClick={() => handleSetHeading(1)}>H1</Button>
              <Button onClick={() => handleSetHeading(2)}>H2</Button>
              <Button onClick={() => handleSetHeading(3)}>H3</Button>
              <Button onClick={() => handleSetHeading(4)}>H4</Button>
              <Select
                size="small"
                value={undefined}
                placeholder="更多"
                style={{ width: 68 }}
                onChange={handleSetHeading}
                options={[
                  { label: 'H5', value: 5 },
                  { label: 'H6', value: 6 },
                  { label: 'H7', value: 7 },
                  { label: 'H8', value: 8 },
                  { label: 'H9', value: 9 },
                ]}
              />
            </Space.Compact>
          )}
        </Space>
      }
      extra={
        <Space>
          {canUseRichMode && (
            <Segmented
              size="small"
              value={activeEditorMode}
              onChange={(mode) => setEditorMode(mode as 'rich' | 'source')}
              options={[
                { label: '预览编辑', value: 'rich' },
                { label: '源码', value: 'source' },
              ]}
            />
          )}
          <Button
            icon={<BulbOutlined />}
            onClick={handleAIExpand}
            loading={isAIExpanding}
            disabled={readOnly || activeEditorMode !== 'source'}
            title={activeEditorMode !== 'source' ? '切换到源码模式后使用' : undefined}
            className="mobile-hide-editor-ai"
          >
            AI扩写
          </Button>
          <Button
            icon={<HighlightOutlined />}
            onClick={handleAIPolish}
            loading={isAIPolishing}
            disabled={readOnly || activeEditorMode !== 'source'}
            title={activeEditorMode !== 'source' ? '切换到源码模式后使用' : undefined}
            className="mobile-hide-editor-ai"
          >
            AI润色
          </Button>
          <Button
            icon={<EditOutlined />}
            onClick={handleAISummarize}
            loading={isAISummarizing}
            disabled={readOnly || activeEditorMode !== 'source'}
            title={activeEditorMode !== 'source' ? '切换到源码模式后使用' : undefined}
            className="mobile-hide-editor-ai"
          >
            AI总结
          </Button>
          {showSaveButton && onSave && (
            <Button
              type="primary"
              icon={<SaveOutlined />}
              onClick={handleSave}
              loading={isSaving}
              disabled={readOnly}
            >
              保存
            </Button>
          )}
        </Space>
      }
      className="h-full mobile-editor-card"
      styles={{ body: { height: 'calc(100% - 60px)', padding: 0 } }}
    >
      <div ref={richEditorHostRef} className="h-full">
        {activeEditorMode === 'rich' ? (
          <MarkdownRichEditor
            value={value}
            onChange={(nextValue) => onChange(normalizeLineEndings(nextValue))}
            readOnly={readOnly}
            headingIdPrefix="md-heading"
          />
        ) : (
          <MonacoEditor
            height="100%"
            language={language}
            theme={theme}
            value={value}
            onChange={(value) => onChange(normalizeLineEndings(value || ''))}
            onMount={handleEditorDidMount}
            options={{
              readOnly,
              wordWrap: 'on',
              lineNumbers: 'on',
              minimap: { enabled: true },
              fontSize: 14,
              fontFamily: 'Consolas, "Courier New", monospace',
              automaticLayout: true,
              scrollBeyondLastLine: false,
              folding: true,
              lineDecorationsWidth: 10,
              lineNumbersMinChars: 3,
              scrollbar: {
                vertical: 'auto',
                horizontal: 'auto',
                verticalScrollbarSize: 12,
                horizontalScrollbarSize: 12,
                useShadows: true,
                verticalHasArrows: false,
                horizontalHasArrows: false,
                verticalSliderSize: 12,
                horizontalSliderSize: 12,
                arrowSize: 11,
              },
            }}
          />
        )}
      </div>
    </Card>
  )
}
