'use client'

import { useState, useEffect, useCallback } from 'react'
import { Card, Tabs, App } from 'antd'
import {
  ReadOutlined,
  ThunderboltOutlined,
  FileTextOutlined,
  EditOutlined
} from '@ant-design/icons'
import ChapterSummaryPanel from './ChapterSummaryPanel'
import FullNovelSummaryPanel from './FullNovelSummaryPanel'
import AIPanel from './AIPanel'
import AIParagraphExpandPanel from './AIParagraphExpandPanel'
import AIRewritePanel from './AIRewritePanel'
import LongformGeneratorPanel from './LongformGeneratorPanel'

interface SimplifiedAISidebarProps {
  novelId: string
  chapterContent: string
  currentChapter?: {
    order: number
    title: string
  } | null
  onAppendResult?: (text: string) => void
  editorApi?: {
    getSelectedText: () => string
    replaceSelection: (text: string) => void
    insertAtCursor: (text: string) => void
  } | null
}

export default function SimplifiedAISidebar({
  novelId,
  chapterContent,
  currentChapter,
  onAppendResult,
  editorApi
}: SimplifiedAISidebarProps) {
  const [activeTab, setActiveTab] = useState('summary')
  const [selectedText, setSelectedText] = useState('')
  const { message } = App.useApp()

  const getGlobalEditorApi = useCallback(() => {
    if (typeof window === 'undefined') return null
    return (window as any).__editorApi || null
  }, [])

  const getSelectedText = useCallback(() => {
    const fromProp = editorApi?.getSelectedText?.() || ''
    if (fromProp.trim()) return fromProp

    const globalApi = getGlobalEditorApi()
    const fromGlobal = globalApi?.getSelectedText?.() || ''
    if (fromGlobal.trim()) return fromGlobal

    if (typeof window !== 'undefined') {
      return window.getSelection()?.toString() || ''
    }
    return ''
  }, [editorApi, getGlobalEditorApi])

  // 更新选中文本的函数
  const updateSelectedText = useCallback(() => {
    const text = getSelectedText()
    setSelectedText(text)
  }, [getSelectedText])

  // 监听全局编辑器API的变化
  useEffect(() => {
    const checkEditorApi = () => {
      if (editorApi || getGlobalEditorApi()) {
        updateSelectedText()
      }
    }

    // 初始检查
    checkEditorApi()

    // 定期检查（每500ms）
    const interval = setInterval(checkEditorApi, 500)

    return () => clearInterval(interval)
  }, [editorApi, getGlobalEditorApi, updateSelectedText])

  const handleAppendResult = (text: string) => {
    if (onAppendResult) {
      onAppendResult(text)
    } else {
      message.success('文本已准备插入，请手动复制到编辑器中')
    }
  }

  const tabItems = [
    {
      key: 'summary',
      label: (
        <span>
          <ReadOutlined className="mr-1" />
          章节概要
        </span>
      ),
      children: (
        <ChapterSummaryPanel
          novelId={novelId}
          getText={() => chapterContent}
          currentChapter={currentChapter}
        />
      )
    },
    {
      key: 'full_summary',
      label: (
        <span>
          <FileTextOutlined className="mr-1" />
          全文概要
        </span>
      ),
      children: (
        <FullNovelSummaryPanel
          novelId={novelId}
        />
      )
    },
    {
      key: 'longform',
      label: (
        <span>
          <ThunderboltOutlined className="mr-1" />
          长篇生成
        </span>
      ),
      children: (
        <LongformGeneratorPanel
          novelId={novelId}
          chapterContent={chapterContent}
          currentChapter={currentChapter}
          onAppendResult={handleAppendResult}
          editorApi={editorApi}
        />
      )
    },
    {
      key: 'sentence',
      label: (
        <span>
          <ThunderboltOutlined className="mr-1" />
          句子成段
        </span>
      ),
      children: (
        <AIPanel
          novelId={novelId}
          onAppendResult={handleAppendResult}
          selectedText={selectedText}
          editorApi={editorApi || undefined}
        />
      )
    },
    {
      key: 'paragraph',
      label: (
        <span>
          <FileTextOutlined className="mr-1" />
          段落成文
        </span>
      ),
      children: (
        <AIParagraphExpandPanel
          novelId={novelId}
          onAppendResult={handleAppendResult}
          selectedText={selectedText}
          editorApi={editorApi || undefined}
        />
      )
    },
    {
      key: 'rewrite',
      label: (
        <span>
          <EditOutlined className="mr-1" />
          改写润色
        </span>
      ),
      children: (
        <AIRewritePanel
          novelId={novelId}
          editorApi={{
            getSelectedText: getSelectedText,
            replaceSelection: (text: string) => {
              const api = editorApi || getGlobalEditorApi()
              if (api) api.replaceSelection(text)
              else onAppendResult?.(`\n${text}\n`)
            },
            insertAtCursor: (text: string) => {
              const api = editorApi || getGlobalEditorApi()
              if (api) api.insertAtCursor(text)
              else onAppendResult?.(text)
            }
          }}
        />
      )
    }
  ]

  return (
    <Card
      title={
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <FileTextOutlined className="mr-2" />
          <span>AI 写作助手</span>
        </div>
      }
      className="h-full"
      styles={{ body: { height: 'calc(100% - 60px)', padding: 0, overflow: 'hidden' } }}
    >
      <div className="h-full overflow-y-auto" style={{ maxHeight: 'calc(100vh - 200px)' }}>
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          destroyOnHidden
          items={tabItems}
          className="h-full"
          tabPosition="top"
          size="small"
          style={{ height: '100%' }}
        />
      </div>
    </Card>
  )
}
