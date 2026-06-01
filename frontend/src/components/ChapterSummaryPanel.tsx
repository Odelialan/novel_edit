'use client'

import { useCallback, useMemo, useRef, useState, useEffect } from 'react'
import { Card, Button, Input, InputNumber, Space, Typography, Collapse, App } from 'antd'
import { ReadOutlined, SaveOutlined, FileTextOutlined } from '@ant-design/icons'
import { useAuthStore } from '@/store/authStore'

const { Text } = Typography


interface ChapterSummaryPanelProps {
  novelId: string
  getText: () => string
  currentChapter?: {
    order: number
    title: string
  } | null
}

export default function ChapterSummaryPanel({ novelId, getText, currentChapter }: ChapterSummaryPanelProps) {
  const { token } = useAuthStore()
  const { message } = App.useApp()
  const [maxSentences, setMaxSentences] = useState<number>(5)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [summary, setSummary] = useState('')
  const [summaryExists, setSummaryExists] = useState(false)
  const [isDirty, setIsDirty] = useState(false)
  const [filePath, setFilePath] = useState('')
  const [isExpanded, setIsExpanded] = useState(true)
  const generationIdRef = useRef(0)
  const loadRequestIdRef = useRef(0)
  const headers = useMemo(() => ({ 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }), [token])

  const loadChapterSummary = useCallback(async (chapterNumber: number) => {
    const requestId = loadRequestIdRef.current + 1
    loadRequestIdRef.current = requestId
    const generationIdAtStart = generationIdRef.current
    try {
      const res = await fetch(`/api/ai/chapter-summary/${novelId}/${chapterNumber}`, { headers })
      const j = await res.json()
      if (requestId !== loadRequestIdRef.current || generationIdAtStart !== generationIdRef.current) {
        return
      }
      if (res.ok && j.ok) {
        setSummary(j.data?.summary || '')
        setSummaryExists(j.data?.exists || false)
        setIsDirty(false)
        setFilePath(j.data?.file_path || '')
      }
    } catch (error) {
      console.error('加载概要失败:', error)
    }
  }, [headers, novelId])

  // 当章节切换时，加载对应的概要
  useEffect(() => {
    if (currentChapter?.order) {
      loadChapterSummary(currentChapter.order)
    } else {
      setSummary('')
      setSummaryExists(false)
      setIsDirty(false)
      setFilePath('')
    }
  }, [currentChapter?.order, loadChapterSummary])

  const persistSummary = async (content: string) => {
    if (!currentChapter?.order) {
      throw new Error('无法确定当前章节编号')
    }

    const res = await fetch('/api/ai/chapter-summary/save', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        novel_id: novelId,
        chapter_number: currentChapter.order,
        summary_content: content
      })
    })
    const j = await res.json()
    if (!res.ok || !j.ok) {
      throw new Error(j.error?.msg || '保存失败')
    }
    return j.data?.file_path || ''
  }

  const generate = async () => {
    if (!currentChapter?.order) {
      message.error('请先选择章节')
      return
    }

    const text = getText?.() || ''
    if (!text.trim()) {
      message.info('请先输入或选择章节内容')
      return
    }
    generationIdRef.current += 1
    try {
      setLoading(true)
      const res = await fetch('/api/ai/summarize', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text,
          max_sentences: maxSentences,
          summary_type: 'chapter',
          novel_id: novelId,
          chapter_number: currentChapter?.order
        })
      })
      const j = await res.json()
      if (res.ok && j.ok) {
        const newSummary = j.data?.result_summary || ''
        if (!newSummary.trim()) {
          message.error('概要生成结果为空，未保存')
          return
        }
        setSummary(newSummary)
        setIsDirty(true)
        setIsExpanded(true) // 生成后自动展开显示内容
        try {
          const savedPath = await persistSummary(newSummary)
          setSummaryExists(true)
          setIsDirty(false)
          setFilePath(savedPath)
          message.success(`概要已生成并保存到 ${savedPath}`)
        } catch (error) {
          setSummaryExists(false)
          message.error(error instanceof Error ? `概要已生成，但${error.message}` : '概要已生成，但保存失败')
        }
      } else {
        message.error(j.error?.msg || '生成失败')
      }
    } catch {
      message.error('生成失败')
    } finally {
      setLoading(false)
    }
  }

  const saveSummary = async () => {
    if (!currentChapter?.order) {
      message.error('无法确定当前章节编号')
      return
    }

    if (!summary.trim()) {
      message.error('概要内容为空，无法保存')
      return
    }

    try {
      setSaving(true)
      const savedPath = await persistSummary(summary)
      setSummaryExists(true)
      setIsDirty(false)
      setFilePath(savedPath)
      message.success(`概要已保存到 ${savedPath}`)
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const getStatusText = () => {
    if (!currentChapter?.order) return '请先选择章节'
    if (!summary && !summaryExists) return '尚未生成概要'
    if (isDirty) return '有未保存修改'
    if (summary && !summaryExists) return '已生成概要（未保存）'
    return `已保存到 ${filePath || `summaries/chapter_${String(currentChapter.order).padStart(3, '0')}_summary.md`}`
  }

  return (
    <Card
      title={
        <span>
          <ReadOutlined className="mr-2" />
          章节概要
        </span>
      }
      size="small"
      extra={
        <Space>
          <Text type="secondary">句数</Text>
          <InputNumber
            size="small"
            min={1}
            max={10}
            value={maxSentences}
            onChange={(v) => typeof v === 'number' && setMaxSentences(v)}
          />
          <Button
            size="small"
            type="primary"
            onClick={generate}
            loading={loading}
          >
            生成
          </Button>
          {summary && (
            <Button
              size="small"
              icon={<SaveOutlined />}
              onClick={saveSummary}
              loading={saving}
              disabled={!isDirty}
            >
              保存
            </Button>
          )}
        </Space>
      }
    >
      <div className="space-y-3">
        {/* 状态提示 */}
        <div className="text-xs text-gray-500 flex items-center">
          <FileTextOutlined className="mr-1" />
          {getStatusText()}
        </div>

        {/* 概要内容区域 */}
        <Collapse
          activeKey={isExpanded ? ['summary'] : []}
          onChange={(keys) => setIsExpanded(Array.isArray(keys) ? keys.includes('summary') : keys === 'summary')}
          size="small"
          ghost
          items={[
            {
              key: 'summary',
              label: (
                <span className="text-sm">
                  概要内容 {summary && `(${summary.length} 字符)`}
                </span>
              ),
              children: (
                <Input.TextArea
                  value={summary}
                  onChange={(event) => {
                    setSummary(event.target.value)
                    setIsDirty(true)
                  }}
                  placeholder="点击生成以获取本章概要，也可以在这里直接输入或修改。"
                  autoSize={{ minRows: 8, maxRows: 18 }}
                  disabled={!currentChapter?.order}
                  className="text-sm"
                />
              )
            }
          ]}
        />
      </div>
    </Card>
  )
}
