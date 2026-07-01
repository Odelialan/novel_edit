'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { Layout, Card, Select, Button, Space, Typography, Divider, Modal, Input, App, Switch, InputNumber, Drawer } from 'antd'
import { BookOutlined, PlusOutlined, SaveOutlined, DragOutlined, MenuFoldOutlined, MenuUnfoldOutlined, CloudSyncOutlined, RobotOutlined } from '@ant-design/icons'
import MonacoEditorComponent from './MonacoEditor'
import { useAuthStore } from '@/store/authStore'
import ExportMenu from './ExportMenu'
import SimplifiedAISidebar from './SimplifiedAISidebar'

const { Content } = Layout
const { Title, Text } = Typography
const { Option } = Select
const AUTOSAVE_SETTINGS_KEY = 'novel-edit-autosave-settings-v3'
const AUTOSAVE_INTERVAL_MINUTES = 30

interface AutosaveSettings {
  enabled: boolean
  intervalMinutes: number
  intervalSeconds?: number
}

interface SaveChapterOptions {
  autosave?: boolean
  silent?: boolean
}

interface Chapter {
  id: string
  title: string
  order: number
  content: string
  novel_id: string
  created_at: string
  updated_at: string
  file_path: string
  file_format: string
  word_count: {
    total: number
    no_punctuation: number
  }
}

interface ChapterEditorProps {
  novelId: string
  novelTitle: string
}

export default function ChapterEditor({ novelId, novelTitle }: ChapterEditorProps) {
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [currentChapter, setCurrentChapter] = useState<Chapter | null>(null)
  const [chapterContent, setChapterContent] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [newChapterTitle, setNewChapterTitle] = useState('')
  const [newChapterFormat, setNewChapterFormat] = useState<'txt' | 'md'>('md')
  const [editorApi, setEditorApi] = useState<{
    getSelectedText: () => string
    replaceSelection: (text: string) => void
    insertAtCursor: (text: string) => void
  } | null>(null)
  const { token } = useAuthStore()
  const { message } = App.useApp()

  // 重命名对话框状态
  const [isRenameVisible, setIsRenameVisible] = useState(false)
  const [renameTitle, setRenameTitle] = useState('')
  const [renameOrder, setRenameOrder] = useState<number | ''>('')
  const [renameFormat, setRenameFormat] = useState<'txt' | 'md'>('md')

  // 拖拽排序状态
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [isSavingOrder, setIsSavingOrder] = useState(false)

  const [chapterListWidth, setChapterListWidth] = useState(300)
  const [chapterListCollapsed, setChapterListCollapsed] = useState(false)
  const [aiPanelCollapsed, setAiPanelCollapsed] = useState(false)
  const [mobileChapterDrawerOpen, setMobileChapterDrawerOpen] = useState(false)
  const [mobileAiDrawerOpen, setMobileAiDrawerOpen] = useState(false)
  const chapterListWidthRef = useRef(300)
  const [autosaveEnabled, setAutosaveEnabled] = useState(true)
  const autosaveIntervalMinutes = AUTOSAVE_INTERVAL_MINUTES
  const [autosaveStatus, setAutosaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [lastAutosaveAt, setLastAutosaveAt] = useState<string | null>(null)
  const [nextAutosaveAt, setNextAutosaveAt] = useState<string | null>(null)
  const currentChapterRef = useRef<Chapter | null>(null)
  const chapterContentRef = useRef('')
  const lastSavedSnapshotRef = useRef<{ chapterId: string; content: string } | null>(null)
  const isAutosavingRef = useRef(false)

  const startChapterListResize = (e: React.MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = chapterListWidthRef.current
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(200, Math.min(500, startWidth + ev.clientX - startX))
      chapterListWidthRef.current = next
      setChapterListWidth(next)
    }
    const onUp = () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  // 实时计算当前编辑内容的字数
  const calculateCurrentWordCount = (text: string) => {
    if (!text) return { total: 0, no_punctuation: 0 }

    // 总字数
    const total = text.replace(/\n/g, '').replace(/\r/g, '').replace(/ /g, '').length

    // 不含标点符号的字数
    const punctuation = /[，。！？；：""''（）【】《》、,.\!?\;:"\'\(\)\[\]<>]/g
    const noPunct = text.replace(punctuation, '').replace(/\n/g, '').replace(/\r/g, '').replace(/ /g, '').length

    return { total, no_punctuation: noPunct }
  }

  const currentWordCount = calculateCurrentWordCount(chapterContent)
  const autosaveStatusText = autosaveStatus === 'saving'
    ? '自动保存中'
    : autosaveStatus === 'error'
      ? '自动保存失败'
      : lastAutosaveAt
        ? `上次自动保存 ${new Date(lastAutosaveAt).toLocaleTimeString('zh-CN')}`
        : '尚未自动保存'
  const nextAutosaveText = autosaveEnabled && nextAutosaveAt
    ? `下次 ${new Date(nextAutosaveAt).toLocaleTimeString('zh-CN')}`
    : ''

  useEffect(() => {
    currentChapterRef.current = currentChapter
  }, [currentChapter])

  useEffect(() => {
    chapterContentRef.current = chapterContent
  }, [chapterContent])

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(AUTOSAVE_SETTINGS_KEY)
      if (!raw) return
      const settings = JSON.parse(raw) as Partial<AutosaveSettings>
      if (typeof settings.enabled === 'boolean') {
        setAutosaveEnabled(settings.enabled)
      }
    } catch {}
  }, [])

  useEffect(() => {
    try {
      window.localStorage.setItem(
        AUTOSAVE_SETTINGS_KEY,
        JSON.stringify({ enabled: autosaveEnabled, intervalMinutes: autosaveIntervalMinutes })
      )
    } catch {}
  }, [autosaveEnabled, autosaveIntervalMinutes])

  // 加载章节列表
  useEffect(() => {
    loadChapters()
  }, [novelId])

  const loadChapters = async () => {
    setIsLoading(true)
    try {
      // 追加时间戳，避免浏览器/代理缓存导致列表不更新
      const response = await fetch(`/api/novels/${encodeURIComponent(novelId)}/chapters?ts=${Date.now()}` , {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      })

      if (response.ok) {
        const result = await response.json()
        if (result.ok) {
          const chaptersData = result.data?.chapters || []
          setChapters(chaptersData)
          if (chaptersData.length > 0) {
            // 自动选择第一个章节
            const firstChapter = chaptersData[0]
            const firstContent = firstChapter.content || ''
            setCurrentChapter(firstChapter)
            setChapterContent(firstContent)
            lastSavedSnapshotRef.current = { chapterId: firstChapter.id, content: firstContent }
            setAutosaveStatus('idle')
            setLastAutosaveAt(null)
          }
        }
      }
    } catch (error) {
      message.error('加载章节失败')
    } finally {
      setIsLoading(false)
    }
  }

  const selectChapter = (chapter: Chapter) => {
    const nextContent = chapter.content || ''
    setCurrentChapter(chapter)
    setChapterContent(nextContent)
    lastSavedSnapshotRef.current = { chapterId: chapter.id, content: nextContent }
    setAutosaveStatus('idle')
    setLastAutosaveAt(null)
  }

  const createNewChapter = async () => {
    if (!newChapterTitle.trim()) {
      message.warning('请输入章节标题')
      return
    }

    try {
      const response = await fetch(`/api/novels/${encodeURIComponent(novelId)}/chapters`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          title: newChapterTitle,
          order: chapters.length + 1,
          content: newChapterFormat === 'md' ? `# ${newChapterTitle}\n\n` : `${newChapterTitle}\n\n`,
          file_format: newChapterFormat
        })
      })

      if (response.ok) {
        const result = await response.json()
        if (result.ok) {
          message.success('章节创建成功')
          setNewChapterTitle('')
          setNewChapterFormat('md')
          // 优先使用后端返回的最新章节列表以避免缓存
          const chaptersData = result.data?.chapters
          if (Array.isArray(chaptersData) && chaptersData.length) {
            const createdChapter = chaptersData[chaptersData.length - 1]
            const createdContent = createdChapter.content || ''
            setChapters(chaptersData)
            setCurrentChapter(createdChapter)
            setChapterContent(createdContent)
            lastSavedSnapshotRef.current = { chapterId: createdChapter.id, content: createdContent }
            setAutosaveStatus('idle')
            setLastAutosaveAt(null)
          } else {
            await loadChapters()
          }
        }
      }
    } catch (error) {
      message.error('创建章节失败')
    }
  }

  const saveChapter = useCallback(async (nextContent?: string, options: SaveChapterOptions = {}) => {
    const chapterToSave = currentChapterRef.current
    if (!chapterToSave) {
      if (!options.silent) message.warning('请先选择章节')
      return false
    }

    const contentToSave = nextContent ?? chapterContentRef.current
    const lastSaved = lastSavedSnapshotRef.current
    if (
      options.autosave &&
      lastSaved?.chapterId === chapterToSave.id &&
      lastSaved.content === contentToSave
    ) {
      return true
    }

    try {
      const response = await fetch(`/api/novels/${encodeURIComponent(novelId)}/chapters/${encodeURIComponent(chapterToSave.id)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          content: contentToSave,
          autosave: Boolean(options.autosave)
        })
      })

      if (response.ok) {
        const result = await response.json()
        if (result.ok) {
          if (!options.silent && !options.autosave) message.success('保存成功')

          // 使用后端返回的完整章节数据更新本地状态
          const updatedChapter = result.data.chapter
          const newChapterData = {
            ...updatedChapter,
            created_at: chapterToSave.created_at, // 保持原创建时间
            updated_at: new Date().toISOString()
          }

          setCurrentChapter(newChapterData)
          lastSavedSnapshotRef.current = { chapterId: updatedChapter.id, content: contentToSave }
          if (options.autosave) {
            const savedAt = new Date().toISOString()
            setAutosaveStatus('saved')
            setLastAutosaveAt(savedAt)
          }

          // 更新章节列表中对应的章节数据
          // 如果章节ID发生了变化（重命名等），需要特殊处理
          const originalChapterId = chapterToSave.id
          const newChapterId = updatedChapter.id

          setChapters(prevChapters => {
            if (originalChapterId === newChapterId) {
              // ID没变，直接更新
              return prevChapters.map(chapter =>
                chapter.id === originalChapterId
                  ? {
                      ...chapter,
                      ...updatedChapter,
                      created_at: chapter.created_at, // 保持原创建时间
                      updated_at: new Date().toISOString()
                    }
                  : chapter
              )
            } else {
              // ID发生了变化，移除旧的，添加新的
              return prevChapters
                .filter(chapter => chapter.id !== originalChapterId)
                .concat([newChapterData])
                .sort((a, b) => a.order - b.order)
            }
          })
          return true
        } else {
          if (!options.silent) message.error(result.error?.msg || '保存失败')
        }
      } else {
        if (!options.silent) message.error('保存失败')
      }
    } catch (error) {
      if (!options.silent) message.error('保存失败')
    }
    if (options.autosave) setAutosaveStatus('error')
    return false
  }, [message, novelId, token])

  const reloadCurrentChapter = useCallback(async () => {
    const chapter = currentChapterRef.current
    if (!chapter) return

    try {
      const response = await fetch(
        `/api/novels/${encodeURIComponent(novelId)}/chapters/${encodeURIComponent(chapter.id)}?ts=${Date.now()}`,
        { headers: { 'Authorization': `Bearer ${token}` } }
      )
      const result = await response.json()
      if (!response.ok || !result.ok) {
        message.error(result.error?.msg || '重新加载章节失败')
        return
      }

      const restoredContent = result.data?.content || ''
      const restoredChapter = {
        ...chapter,
        ...result.data,
        updated_at: new Date().toISOString(),
      }
      setCurrentChapter(restoredChapter)
      setChapterContent(restoredContent)
      lastSavedSnapshotRef.current = { chapterId: restoredChapter.id, content: restoredContent }
      setChapters((previous) => previous.map((item) => (
        item.id === restoredChapter.id ? { ...item, ...restoredChapter } : item
      )))
    } catch {
      message.error('重新加载章节失败')
    }
  }, [message, novelId, token])

  useEffect(() => {
    if (!autosaveEnabled || !currentChapter?.id) {
      setNextAutosaveAt(null)
      return
    }

    const intervalMs = Math.max(1, autosaveIntervalMinutes) * 60 * 1000
    let timer: number | null = null
    let deadline = 0
    let disposed = false
    let running = false

    const scheduleNext = () => {
      if (disposed) return
      deadline = Date.now() + intervalMs
      setNextAutosaveAt(new Date(deadline).toISOString())
      timer = window.setTimeout(() => {
        void runAutosave()
      }, intervalMs)
    }

    const runAutosave = async () => {
      if (disposed || running) return
      if (timer !== null) {
        window.clearTimeout(timer)
        timer = null
      }

      const chapter = currentChapterRef.current
      if (!chapter || isAutosavingRef.current) {
        scheduleNext()
        return
      }

      const content = chapterContentRef.current
      const lastSaved = lastSavedSnapshotRef.current
      const hasChanges = lastSaved?.chapterId !== chapter.id || lastSaved.content !== content

      if (hasChanges) {
        running = true
        isAutosavingRef.current = true
        setAutosaveStatus('saving')
        try {
          const saved = await saveChapter(content, { autosave: true, silent: true })
          if (!saved) setAutosaveStatus('error')
        } finally {
          running = false
          isAutosavingRef.current = false
        }
      }

      scheduleNext()
    }

    const runIfOverdue = () => {
      if (document.visibilityState === 'visible' && Date.now() >= deadline) {
        void runAutosave()
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') runIfOverdue()
    }

    scheduleNext()
    window.addEventListener('focus', runIfOverdue)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      disposed = true
      if (timer !== null) window.clearTimeout(timer)
      window.removeEventListener('focus', runIfOverdue)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [autosaveEnabled, autosaveIntervalMinutes, currentChapter?.id, saveChapter])

  const deleteChapter = async (chapterId: string) => {
    try {
      const response = await fetch(`/api/novels/${encodeURIComponent(novelId)}/chapters/${encodeURIComponent(chapterId)}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      })

      if (response.ok) {
        message.success('章节删除成功')
        loadChapters() // 重新加载章节列表
        if (currentChapter?.id === chapterId) {
          setCurrentChapter(null)
          setChapterContent('')
        }
      }
    } catch (error) {
      message.error('删除章节失败')
    }
  }

  const openRenameModal = (chapter: Chapter) => {
    setCurrentChapter(chapter)
    setRenameTitle(chapter.title)
    setRenameOrder(chapter.order)
    setRenameFormat(chapter.file_format as 'txt' | 'md')
    setIsRenameVisible(true)
  }

  const handleRename = async () => {
    if (!currentChapter) {
      setIsRenameVisible(false)
      return
    }
    if (!renameTitle.trim()) {
      message.warning('请输入章节新标题')
      return
    }
    try {
      const response = await fetch(`/api/novels/${encodeURIComponent(novelId)}/chapters/${encodeURIComponent(currentChapter.id)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          title: renameTitle.trim(),
          order: typeof renameOrder === 'number' ? renameOrder : currentChapter.order,
          file_format: renameFormat
        })
      })
      if (response.ok) {
        const result = await response.json()
        if (result.ok) {
          message.success('重命名成功')
          setIsRenameVisible(false)
          await loadChapters()
        }
      }
    } catch (e) {
      message.error('重命名失败')
    }
  }

  // 拖拽排序相关函数
  const onDragStart = (chapterId: string) => {
    setDraggingId(chapterId)
  }

  const onDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
  }

  const onDrop = (targetChapterId: string) => {
    if (!draggingId || draggingId === targetChapterId) {
      setDraggingId(null)
      return
    }

    const currentChapters = [...chapters]
    const fromIndex = currentChapters.findIndex(c => c.id === draggingId)
    const toIndex = currentChapters.findIndex(c => c.id === targetChapterId)

    if (fromIndex < 0 || toIndex < 0) {
      setDraggingId(null)
      return
    }

    // 重新排列章节
    const [movedChapter] = currentChapters.splice(fromIndex, 1)
    currentChapters.splice(toIndex, 0, movedChapter)

    // 更新章节的order字段
    const updatedChapters = currentChapters.map((chapter, index) => ({
      ...chapter,
      order: index + 1
    }))

    setChapters(updatedChapters)
    setDraggingId(null)
  }

  const saveChapterOrder = async () => {
    if (isSavingOrder) return

    try {
      setIsSavingOrder(true)

      // 依次更新每个章节的order
      for (let i = 0; i < chapters.length; i++) {
        const chapter = chapters[i]
        const newOrder = i + 1

        if (chapter.order !== newOrder) {
          await fetch(`/api/novels/${encodeURIComponent(novelId)}/chapters/${encodeURIComponent(chapter.id)}`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({
              order: newOrder,
              title: chapter.title
            })
          })
        }
      }

      message.success('章节顺序已保存')
      await loadChapters() // 重新加载以确保数据同步
    } catch (error) {
      message.error('保存章节顺序失败')
    } finally {
      setIsSavingOrder(false)
    }
  }

  const exportNovel = async (format: 'txt' | 'docx') => {
    try {
      const response = await fetch(`/api/utils/export/${encodeURIComponent(novelId)}?format=${format}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      })

      if (response.ok) {
        // 获取文件名
        const contentDisposition = response.headers.get('content-disposition')
        let filename = `${novelTitle}_${new Date().toISOString().slice(0, 10)}.${format}`
        if (contentDisposition) {
          const filenameMatch = contentDisposition.match(/filename="?([^"]*)"?/)
          if (filenameMatch) {
            filename = filenameMatch[1]
          }
        }

        // 下载文件
        const blob = await response.blob()
        const url = window.URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = filename
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
        window.URL.revokeObjectURL(url)

        message.success(`${format.toUpperCase()}导出成功`)
      } else {
        message.error('导出失败')
      }
    } catch (error) {
      message.error(`导出${format.toUpperCase()}失败`)
    }
  }

  const renderChapterListContent = (options: { drawer?: boolean } = {}) => (
    <div className="h-full flex flex-col">
      <div className="p-4 flex-shrink-0 chapter-list-head">
        <div className="flex justify-between items-center mb-4 chapter-list-title-row">
          <Title level={4} className="!mb-0">
            <BookOutlined className="mr-2" />
            {novelTitle}
          </Title>

          <Space>
            {!options.drawer && (
              <Button
                size="small"
                type="text"
                icon={<MenuFoldOutlined />}
                onClick={() => setChapterListCollapsed(true)}
                title="收起章节目录"
              />
            )}
            <Button
              size="small"
              type="primary"
              icon={<SaveOutlined />}
              loading={isSavingOrder}
              onClick={saveChapterOrder}
              title="保存章节顺序"
            >
              保存顺序
            </Button>
            <ExportMenu novelId={novelId} />
          </Space>
        </div>

        <div className="mb-4 space-y-2">
          <Space.Compact className="w-full">
            <input
              type="text"
              placeholder="新章节标题"
              value={newChapterTitle}
              onChange={(e) => setNewChapterTitle(e.target.value)}
              className="flex-1 px-3 py-2 border border-gray-300 rounded-l-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              onKeyPress={(e) => e.key === 'Enter' && createNewChapter()}
            />
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={createNewChapter}
              className="rounded-l-none"
            >
              新建
            </Button>
          </Space.Compact>
          <div className="flex items-center gap-2">
            <Text className="text-sm">文件格式:</Text>
            <Select
              value={newChapterFormat}
              onChange={setNewChapterFormat}
              size="small"
              style={{ width: 100 }}
            >
              <Option value="md">Markdown</Option>
              <Option value="txt">纯文本</Option>
            </Select>
          </div>
        </div>

        <Divider />
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-4 chapter-list-scroll">
        <div className="space-y-2">
          {chapters.map((chapter, index) => (
            <Card
              key={chapter.id}
              size="small"
              className={`cursor-pointer hover:shadow-md transition-all ${
                currentChapter?.id === chapter.id ? 'ring-2 ring-blue-500' : ''
              } ${
                draggingId === chapter.id ? 'opacity-50 bg-blue-50' : ''
              }`}
              onClick={() => {
                selectChapter(chapter)
                if (options.drawer) setMobileChapterDrawerOpen(false)
              }}
              draggable={!options.drawer}
              onDragStart={() => onDragStart(chapter.id)}
              onDragOver={onDragOver}
              onDrop={() => onDrop(chapter.id)}
              actions={[
                <Button
                  key="rename"
                  type="text"
                  size="small"
                  onClick={(e) => {
                    e.stopPropagation()
                    openRenameModal(chapter)
                  }}
                >
                  重命名
                </Button>,
                <Button
                  key="delete"
                  type="text"
                  danger
                  size="small"
                  onClick={(e) => {
                    e.stopPropagation()
                    deleteChapter(chapter.id)
                  }}
                >
                  删除
                </Button>
              ]}
            >
              <div className="flex items-center gap-2">
                <DragOutlined className="text-gray-400 cursor-move" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <Text strong className="truncate">{`${String(index + 1).padStart(3, '0')}. ${chapter.title}`}</Text>
                    <span className={`px-1.5 py-0.5 text-xs rounded shrink-0 ${
                      chapter.file_format === 'md'
                        ? 'bg-blue-100 text-blue-600'
                        : 'bg-gray-100 text-gray-600'
                    }`}>
                      {chapter.file_format?.toUpperCase() || 'TXT'}
                    </span>
                  </div>
                  <br />
                  <Text type="secondary" className="text-xs">
                    总字数: {chapter.word_count?.total || 0}
                  </Text>
                  <br />
                  <Text type="secondary" className="text-xs">
                    纯文字: {chapter.word_count?.no_punctuation || 0}
                  </Text>
                </div>
              </div>
            </Card>
          ))}
        </div>
        {!options.drawer && (
          <div className="text-xs text-gray-400 mt-2 text-center">
            拖拽章节卡片可调整顺序，点击"保存顺序"生效
          </div>
        )}
      </div>
    </div>
  )

  const renderAiSidebar = () => (
    <SimplifiedAISidebar
      novelId={novelId}
      chapterContent={chapterContent}
      currentChapter={currentChapter}
      onAppendResult={(text) => setChapterContent(prev => prev + text)}
      onVersionRestored={reloadCurrentChapter}
      editorApi={editorApi}
    />
  )

  return (
    <Layout className="chapter-editor-shell" style={{ height: '100%', flexDirection: 'row' }}>
      <div
        className="chapter-list-panel hidden md:block"
        style={{
          width: chapterListCollapsed ? 48 : chapterListWidth,
          minWidth: chapterListCollapsed ? 48 : chapterListWidth,
          flexShrink: 0,
          position: 'relative',
          height: '100%',
          overflow: 'hidden',
          background: 'white',
          borderRight: '1px solid #f0f0f0',
        }}
      >
        {chapterListCollapsed ? (
          <div className="p-2">
            <Button
              type="text"
              icon={<MenuUnfoldOutlined />}
              onClick={() => setChapterListCollapsed(false)}
              title="展开章节目录"
            />
          </div>
        ) : (
        <div className="h-full flex flex-col">
          {/* 固定头部区域 */}
          <div className="p-4 flex-shrink-0">
            <div className="flex justify-between items-center mb-4">
              <Title level={4} className="!mb-0">
                <BookOutlined className="mr-2" />
                {novelTitle}
              </Title>

              <Space>
                <Button
                  size="small"
                  type="text"
                  icon={<MenuFoldOutlined />}
                  onClick={() => setChapterListCollapsed(true)}
                  title="收起章节目录"
                />
                <Button
                  size="small"
                  type="primary"
                  icon={<SaveOutlined />}
                  loading={isSavingOrder}
                  onClick={saveChapterOrder}
                  title="保存章节顺序"
                >
                  保存顺序
                </Button>
                <ExportMenu novelId={novelId} />
              </Space>
            </div>

            <div className="mb-4 space-y-2">
              <Space.Compact className="w-full">
                <input
                  type="text"
                  placeholder="新章节标题"
                  value={newChapterTitle}
                  onChange={(e) => setNewChapterTitle(e.target.value)}
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-l-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  onKeyPress={(e) => e.key === 'Enter' && createNewChapter()}
                />
                <Button
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={createNewChapter}
                  className="rounded-l-none"
                >
                  新建
                </Button>
              </Space.Compact>
              <div className="flex items-center gap-2">
                <Text className="text-sm">文件格式:</Text>
                <Select
                  value={newChapterFormat}
                  onChange={setNewChapterFormat}
                  size="small"
                  style={{ width: 100 }}
                >
                  <Option value="md">Markdown</Option>
                  <Option value="txt">纯文本</Option>
                </Select>
              </div>
            </div>

            <Divider />
          </div>

          {/* 可滚动的章节列表区域 */}
          <div className="flex-1 overflow-y-auto px-4 pb-4">
            <div className="space-y-2">
              {chapters.map((chapter, index) => (
                <Card
                  key={chapter.id}
                  size="small"
                  className={`cursor-pointer hover:shadow-md transition-all ${
                    currentChapter?.id === chapter.id ? 'ring-2 ring-blue-500' : ''
                  } ${
                    draggingId === chapter.id ? 'opacity-50 bg-blue-50' : ''
                  }`}
                  onClick={() => selectChapter(chapter)}
                  draggable
                  onDragStart={() => onDragStart(chapter.id)}
                  onDragOver={onDragOver}
                  onDrop={() => onDrop(chapter.id)}
                  actions={[
                    <Button
                      key="rename"
                      type="text"
                      size="small"
                      onClick={(e) => {
                        e.stopPropagation()
                        openRenameModal(chapter)
                      }}
                    >
                      重命名
                    </Button>,
                    <Button
                      key="delete"
                      type="text"
                      danger
                      size="small"
                      onClick={(e) => {
                        e.stopPropagation()
                        deleteChapter(chapter.id)
                      }}
                    >
                      删除
                    </Button>
                  ]}
                >
                  <div className="flex items-center gap-2">
                    <DragOutlined className="text-gray-400 cursor-move" />
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <Text strong>{`${String(index + 1).padStart(3, '0')}. ${chapter.title}`}</Text>
                        <span className={`px-1.5 py-0.5 text-xs rounded ${
                          chapter.file_format === 'md'
                            ? 'bg-blue-100 text-blue-600'
                            : 'bg-gray-100 text-gray-600'
                        }`}>
                          {chapter.file_format?.toUpperCase() || 'TXT'}
                        </span>
                      </div>
                      <br />
                      <Text type="secondary" className="text-xs">
                        总字数: {chapter.word_count?.total || 0}
                      </Text>
                      <br />
                      <Text type="secondary" className="text-xs">
                        纯文字: {chapter.word_count?.no_punctuation || 0}
                      </Text>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
            <div className="text-xs text-gray-400 mt-2 text-center">
              拖拽章节卡片可调整顺序，点击"保存顺序"生效
            </div>
          </div>
        </div>
        )}
        {/* Drag resize handle */}
        {!chapterListCollapsed && (
        <div
          className="chapter-resize-handle"
          style={{
            position: 'absolute',
            right: 0,
            top: 0,
            bottom: 0,
            width: 4,
            cursor: 'col-resize',
            zIndex: 10,
          }}
          onMouseDown={startChapterListResize}
          onMouseEnter={e => (e.currentTarget.style.background = '#bfdbfe')}
          onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
        />
        )}
      </div>

      <Drawer
        title="章节目录"
        placement="left"
        width="88vw"
        open={mobileChapterDrawerOpen}
        onClose={() => setMobileChapterDrawerOpen(false)}
        className="mobile-only-drawer"
        styles={{ body: { padding: 0 } }}
      >
        {renderChapterListContent({ drawer: true })}
      </Drawer>

      <Content className="p-4 chapter-editor-content" style={{ height: '100%', overflow: 'hidden' }}>
        {currentChapter ? (
          <div className="flex h-full min-w-0 gap-4 chapter-editor-main-row">
            {/* 中间：章节编辑区域 */}
            <div className="min-w-0 flex-1 chapter-editor-main-pane">
              <Card
                title={
                  <div className="flex justify-between items-center chapter-editor-current-header">
                    <div>
                      <Title level={4} className="!mb-1">
                        {`${String(currentChapter.order).padStart(3, '0')}. ${currentChapter.title}`}
                      </Title>
                      <Text type="secondary">章节 {currentChapter.order}</Text>
                    </div>
                    <div className="text-right chapter-editor-stats">
                      <div className="space-x-4">
                        <span className="text-sm">
                          <Text strong>总字数: </Text>
                          <Text type="secondary">{currentWordCount.total}</Text>
                        </span>
                        <span className="text-sm">
                          <Text strong>纯文字: </Text>
                          <Text type="secondary">{currentWordCount.no_punctuation}</Text>
                        </span>
                      </div>
                      <div className="text-xs text-gray-400 mt-1">
                        实时统计
                      </div>
                    </div>
                  </div>
                }
                extra={
                  <Space size={8} wrap>
                    <div className="mobile-editor-actions">
                      <Button
                        size="small"
                        icon={<BookOutlined />}
                        onClick={() => setMobileChapterDrawerOpen(true)}
                      >
                        目录
                      </Button>
                      <Button
                        size="small"
                        icon={<RobotOutlined />}
                        onClick={() => setMobileAiDrawerOpen(true)}
                      >
                        AI
                      </Button>
                    </div>
                    <Text
                      type={autosaveStatus === 'error' ? 'danger' : 'secondary'}
                      className="text-xs mobile-autosave-status"
                    >
                      {autosaveStatusText}{nextAutosaveText ? ` · ${nextAutosaveText}` : ''}
                    </Text>
                    <Switch
                      size="small"
                      checked={autosaveEnabled}
                      onChange={setAutosaveEnabled}
                      checkedChildren="自动"
                      unCheckedChildren="关"
                    />
                    <InputNumber
                      size="small"
                      min={1}
                      max={1440}
                      step={1}
                      value={autosaveIntervalMinutes}
                      disabled
                      addonBefore={<CloudSyncOutlined />}
                      addonAfter="分钟"
                      style={{ width: 142 }}
                    />
                  </Space>
                }
                className="h-full chapter-editor-current-card"
                styles={{ body: { height: 'calc(100% - 60px)', padding: 0, overflow: 'hidden' } }}
              >
                <MonacoEditorComponent
                  value={chapterContent}
                  onChange={(value) => setChapterContent(value || '')}
                  onSave={saveChapter}
                  novelId={novelId}
                  chapterId={currentChapter.id}
                  language={currentChapter.file_format === 'md' ? 'markdown' : 'plaintext'}
                  theme="vs-dark"
                  readOnly={false}
                  onExposeEditorApi={(api) => {
                    // 设置编辑器API状态
                    setEditorApi(api)
                    // 暴露编辑器API到全局，供AI面板使用
                    ;(window as any).__editorApi = api
                  }}
                />
              </Card>
            </div>

            {/* 右侧：AI 面板 */}
            {aiPanelCollapsed ? (
              <div className="flex w-12 shrink-0 items-start justify-center rounded border bg-white py-2 chapter-editor-ai-collapsed">
                <Button
                  type="text"
                  icon={<MenuFoldOutlined />}
                  onClick={() => setAiPanelCollapsed(false)}
                  title="展开右侧栏"
                />
              </div>
            ) : (
            <div className="w-[360px] shrink-0 chapter-editor-ai-panel">
              <div className="mb-2 flex justify-end">
                <Button
                  type="text"
                  size="small"
                  icon={<MenuUnfoldOutlined />}
                  onClick={() => setAiPanelCollapsed(true)}
                  title="收起右侧栏"
                />
              </div>
              <div style={{ height: 'calc(100% - 32px)' }}>
              {renderAiSidebar()}
              </div>
            </div>
            )}
          </div>
        ) : (
          <Card className="h-full flex items-center justify-center">
            <div className="text-center text-gray-500">
              <BookOutlined className="text-6xl mb-4" />
              <Title level={4}>请选择或创建章节</Title>
              <Text>在左侧选择现有章节或创建新章节开始写作</Text>
            </div>
          </Card>
        )}
      </Content>
      <Drawer
        title="AI 写作助手"
        placement="right"
        width="94vw"
        open={mobileAiDrawerOpen}
        onClose={() => setMobileAiDrawerOpen(false)}
        className="mobile-only-drawer mobile-ai-drawer"
        styles={{ body: { padding: 0 } }}
      >
        <div className="mobile-ai-drawer-body">
          {renderAiSidebar()}
        </div>
      </Drawer>
      {/* 重命名对话框 */}
      <Modal
        title="重命名/调整序号"
        open={isRenameVisible}
        onOk={handleRename}
        onCancel={() => setIsRenameVisible(false)}
        okText="确定"
        cancelText="取消"
      >
        <div className="space-y-3">
          <div>
            <Text>新标题</Text>
            <Input
              value={renameTitle}
              onChange={(e) => setRenameTitle(e.target.value)}
              placeholder="请输入新标题"
            />
          </div>
          <div>
            <Text>序号（可选）</Text>
            <Input
              value={renameOrder}
              onChange={(e) => {
                const v = e.target.value
                if (v === '') return setRenameOrder('')
                const num = Number(v)
                if (!Number.isNaN(num)) setRenameOrder(num)
              }}
              placeholder="例如：1、2、3"
            />
          </div>
          <div>
            <Text>文件格式</Text>
            <Select
              value={renameFormat}
              onChange={setRenameFormat}
              style={{ width: '100%' }}
            >
              <Option value="md">Markdown (.md)</Option>
              <Option value="txt">纯文本 (.txt)</Option>
            </Select>
          </div>
        </div>
      </Modal>
    </Layout>
  )
}
