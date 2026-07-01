'use client'

import { useState, useEffect, useCallback } from 'react'
import { Card, Select, App } from 'antd'
import {
  ReadOutlined,
  ThunderboltOutlined,
  FileTextOutlined,
  EditOutlined,
  HistoryOutlined
} from '@ant-design/icons'
import ChapterSummaryPanel from './ChapterSummaryPanel'
import FullNovelSummaryPanel from './FullNovelSummaryPanel'
import AIPanel from './AIPanel'
import AIParagraphExpandPanel from './AIParagraphExpandPanel'
import AIRewritePanel from './AIRewritePanel'
import LongformGeneratorPanel from './LongformGeneratorPanel'
import RandomNamePanel from './RandomNamePanel'
import VersionPanel from './VersionPanel'

interface SimplifiedAISidebarProps {
  novelId: string
  chapterContent: string
  currentChapter?: {
    id: string
    order: number
    title: string
    updated_at?: string
  } | null
  onAppendResult?: (text: string) => void
  onVersionRestored?: () => void | Promise<void>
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
  onVersionRestored,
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

  const sidebarItems = [
    {
      key: 'versions',
      label: (
        <span>
          <HistoryOutlined className="mr-1" />
          最近修改版本
        </span>
      ),
      children: currentChapter ? (
        <VersionPanel
          novelId={novelId}
          originalFile={`chapters/${currentChapter.id}`}
          limit={20}
          compact
          refreshKey={currentChapter.updated_at}
          onRestored={onVersionRestored}
        />
      ) : null
    },
    {
      key: 'names',
      label: '随机生成',
      children: (
        <RandomNamePanel
          onInsert={(text) => {
            const api = editorApi || getGlobalEditorApi()
            if (api) api.insertAtCursor(text)
            else onAppendResult?.(text)
          }}
        />
      )
    },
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

  const activeItem = sidebarItems.find((item) => item.key === activeTab) || sidebarItems[0]

  return (
    <Card
      title={
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <FileTextOutlined className="mr-2" />
          <span>AI 写作助手</span>
        </div>
      }
      className="h-full"
      styles={{ body: { height: 'calc(100% - 60px)', padding: 12, overflow: 'hidden', display: 'flex', flexDirection: 'column' } }}
    >
      <Select
        className="w-full shrink-0"
        value={activeTab}
        onChange={setActiveTab}
        options={sidebarItems.map(({ key, label }) => ({ value: key, label }))}
      />
      <div className="mt-3 min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        {activeItem.children}
      </div>
    </Card>
  )
}
