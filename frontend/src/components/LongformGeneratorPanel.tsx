'use client'

import { useState } from 'react'
import { Alert, App, Button, Card, Collapse, Input, InputNumber, Space, Typography } from 'antd'
import { BranchesOutlined, DownloadOutlined, FileSearchOutlined, SaveOutlined, SendOutlined } from '@ant-design/icons'
import { useAuthStore } from '@/store/authStore'

const { TextArea } = Input
const { Text } = Typography

interface LongformGeneratorPanelProps {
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

type LoadingAction = 'design' | 'plan' | 'draft' | 'memory' | 'check' | null

export default function LongformGeneratorPanel({
  novelId,
  chapterContent,
  currentChapter,
  onAppendResult,
  editorApi
}: LongformGeneratorPanelProps) {
  const { token } = useAuthStore()
  const { message } = App.useApp()
  const [loadingAction, setLoadingAction] = useState<LoadingAction>(null)

  const [startChapter, setStartChapter] = useState<number>(currentChapter?.order || 1)
  const [endChapter, setEndChapter] = useState<number>((currentChapter?.order || 1) + 9)
  const [targetChapters, setTargetChapters] = useState<number>(100)
  const [targetWordCount, setTargetWordCount] = useState<number>(1000000)
  const [perChapterWords, setPerChapterWords] = useState<number>(8000)

  const [targetWords, setTargetWords] = useState<number>(3000)
  const [chapterBrief, setChapterBrief] = useState('')
  const [guidance, setGuidance] = useState('')
  const [designResult, setDesignResult] = useState('')
  const [planResult, setPlanResult] = useState('')
  const [draftResult, setDraftResult] = useState('')
  const [memoryResult, setMemoryResult] = useState('')
  const [consistencyResult, setConsistencyResult] = useState('')

  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json'
  }

  const postLongform = async (path: string, body: Record<string, unknown>) => {
    const response = await fetch(`/api/longform/${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    })
    const result = await response.json()
    if (!response.ok || !result.ok) {
      throw new Error(result.error?.msg || '生成失败')
    }
    return result.data || {}
  }

  const generateDesign = async () => {
    try {
      setLoadingAction('design')
      const data = await postLongform('chapter-design-batch', {
        novel_id: novelId,
        start_chapter: startChapter,
        end_chapter: endChapter,
        target_chapters: targetChapters,
        target_word_count: targetWordCount,
        per_chapter_words: perChapterWords,
        guidance,
        max_tokens: 8000
      })
      setDesignResult(data.result_text || '')
      message.success('分章设计生成完成')
    } catch (error: any) {
      message.error(error.message || '分章设计生成失败')
    } finally {
      setLoadingAction(null)
    }
  }

  const generatePlan = async () => {
    if (!currentChapter) {
      message.warning('请先选择章节')
      return
    }
    try {
      setLoadingAction('plan')
      const data = await postLongform('chapter-plan', {
        novel_id: novelId,
        chapter_order: currentChapter.order,
        chapter_title: currentChapter.title,
        chapter_brief: chapterBrief,
        target_words: targetWords,
        guidance,
        max_tokens: 4000
      })
      setPlanResult(data.result_text || '')
      message.success('章节计划生成完成')
    } catch (error: any) {
      message.error(error.message || '章节计划生成失败')
    } finally {
      setLoadingAction(null)
    }
  }

  const generateDraft = async () => {
    if (!currentChapter) {
      message.warning('请先选择章节')
      return
    }
    try {
      setLoadingAction('draft')
      const mergedBrief = [chapterBrief, planResult ? `章节计划：\n${planResult}` : ''].filter(Boolean).join('\n\n')
      const data = await postLongform('chapter-draft', {
        novel_id: novelId,
        chapter_order: currentChapter.order,
        chapter_title: currentChapter.title,
        chapter_brief: mergedBrief,
        current_content: chapterContent,
        target_words: targetWords,
        guidance,
        max_tokens: Math.max(4000, Math.min(32000, Math.ceil(targetWords * 1.8)))
      })
      setDraftResult(data.result_text || '')
      message.success('章节正文生成完成')
    } catch (error: any) {
      message.error(error.message || '章节正文生成失败')
    } finally {
      setLoadingAction(null)
    }
  }

  const generateMemory = async () => {
    if (!currentChapter) {
      message.warning('请先选择章节')
      return
    }
    const text = chapterContent.trim()
    if (!text) {
      message.warning('当前章节没有正文')
      return
    }
    try {
      setLoadingAction('memory')
      const data = await postLongform('chapter-memory', {
        novel_id: novelId,
        chapter_order: currentChapter.order,
        chapter_title: currentChapter.title,
        chapter_content: text,
        save: true,
        max_tokens: 3000
      })
      setMemoryResult(data.result_text || '')
      message.success(data.file_path ? `章节记忆已保存到 ${data.file_path}` : '章节记忆生成完成')
    } catch (error: any) {
      message.error(error.message || '章节记忆生成失败')
    } finally {
      setLoadingAction(null)
    }
  }

  const runConsistencyCheck = async () => {
    const text = chapterContent.trim()
    if (!text) {
      message.warning('当前章节没有正文')
      return
    }
    try {
      setLoadingAction('check')
      const data = await postLongform('consistency-check', {
        novel_id: novelId,
        chapter_content: text,
        max_tokens: 4000
      })
      setConsistencyResult(data.result_text || '')
      message.success('一致性检查完成')
    } catch (error: any) {
      message.error(error.message || '一致性检查失败')
    } finally {
      setLoadingAction(null)
    }
  }

  const insertDraft = () => {
    if (!draftResult.trim()) return
    if (editorApi) {
      editorApi.insertAtCursor(`\n${draftResult}\n`)
      message.success('已插入到光标位置')
      return
    }
    onAppendResult?.(`\n${draftResult}\n`)
    message.success('已追加到章节')
  }

  return (
    <Card
      title={<span><BranchesOutlined className="mr-2" />长篇生成</span>}
      size="small"
      className="h-full"
      styles={{ body: { height: 'calc(100% - 48px)', overflow: 'auto' } }}
    >
      <div className="space-y-3">
        <Alert
          type="info"
          showIcon
          message="按章节规划、正文、记忆三步推进长篇。百万字不是单次生成，而是章节级循环。"
        />

        <Collapse
          defaultActiveKey={['draft']}
          items={[
            {
              key: 'design',
              label: '分章批量规划',
              children: (
                <div className="space-y-3">
                  <Space wrap>
                    <Text>范围</Text>
                    <InputNumber min={1} value={startChapter} onChange={(v) => typeof v === 'number' && setStartChapter(v)} />
                    <Text>至</Text>
                    <InputNumber min={startChapter} value={endChapter} onChange={(v) => typeof v === 'number' && setEndChapter(v)} />
                  </Space>
                  <Space wrap>
                    <Text>全书章节</Text>
                    <InputNumber min={1} value={targetChapters} onChange={(v) => typeof v === 'number' && setTargetChapters(v)} />
                    <Text>全书字数</Text>
                    <InputNumber min={1000} step={10000} value={targetWordCount} onChange={(v) => typeof v === 'number' && setTargetWordCount(v)} />
                  </Space>
                  <Space wrap>
                    <Text>单章参考</Text>
                    <InputNumber min={500} step={500} value={perChapterWords} onChange={(v) => typeof v === 'number' && setPerChapterWords(v)} />
                    <Button type="primary" icon={<SendOutlined />} loading={loadingAction === 'design'} onClick={generateDesign}>
                      生成分章设计
                    </Button>
                  </Space>
                  <TextArea rows={10} value={designResult} onChange={(e) => setDesignResult(e.target.value)} placeholder="分章设计结果" />
                </div>
              )
            },
            {
              key: 'draft',
              label: '当前章计划与正文',
              children: (
                <div className="space-y-3">
                  <Space wrap>
                    <Text>当前章</Text>
                    <Text strong>{currentChapter ? `${currentChapter.order}. ${currentChapter.title}` : '未选择'}</Text>
                    <Text>目标字数</Text>
                    <InputNumber min={300} step={500} value={targetWords} onChange={(v) => typeof v === 'number' && setTargetWords(v)} />
                  </Space>
                  <TextArea rows={4} value={chapterBrief} onChange={(e) => setChapterBrief(e.target.value)} placeholder="本章设想、分章设计摘录或续写要求" />
                  <TextArea rows={2} value={guidance} onChange={(e) => setGuidance(e.target.value)} placeholder="全局补充要求，可为空" />
                  <Space wrap>
                    <Button icon={<FileSearchOutlined />} loading={loadingAction === 'plan'} onClick={generatePlan}>
                      生成章节计划
                    </Button>
                    <Button type="primary" icon={<SendOutlined />} loading={loadingAction === 'draft'} onClick={generateDraft}>
                      生成正文
                    </Button>
                    <Button icon={<DownloadOutlined />} disabled={!draftResult} onClick={insertDraft}>
                      插入正文
                    </Button>
                  </Space>
                  <TextArea rows={8} value={planResult} onChange={(e) => setPlanResult(e.target.value)} placeholder="章节计划 JSON" />
                  <TextArea rows={14} value={draftResult} onChange={(e) => setDraftResult(e.target.value)} placeholder="章节正文结果" />
                </div>
              )
            },
            {
              key: 'memory',
              label: '章节记忆与检查',
              children: (
                <div className="space-y-3">
                  <Space wrap>
                    <Button icon={<SaveOutlined />} loading={loadingAction === 'memory'} onClick={generateMemory}>
                      提取并保存当前章记忆
                    </Button>
                    <Button icon={<FileSearchOutlined />} loading={loadingAction === 'check'} onClick={runConsistencyCheck}>
                      检查当前章一致性
                    </Button>
                  </Space>
                  <TextArea rows={12} value={memoryResult} onChange={(e) => setMemoryResult(e.target.value)} placeholder="结构化章节记忆 JSON" />
                  <TextArea rows={10} value={consistencyResult} onChange={(e) => setConsistencyResult(e.target.value)} placeholder="一致性检查 JSON" />
                </div>
              )
            }
          ]}
        />
      </div>
    </Card>
  )
}
