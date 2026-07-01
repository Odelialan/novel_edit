'use client'

import { useState, useRef } from 'react'
import { Layout, Menu, Button, Typography, Space, Avatar, Dropdown, App, InputNumber, Drawer } from 'antd'
import {
  BookOutlined,
  UserOutlined,
  SettingOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  RobotOutlined,
  TrophyOutlined,
  ToolOutlined,
  DeleteOutlined,
  ApiOutlined
} from '@ant-design/icons'
import NovelList from './NovelList'
import ChapterEditor from './ChapterEditor'
import OutlineManager from './OutlineManager'
import TimelinePanel from './TimelinePanel'
import WorldMapPanel from './WorldMapPanel'
import PowerSystemPanel from './PowerSystemPanel'
import AIWorldPanel from './AIWorldPanel'
import AIPromptManager from './AIPromptManager'
import AIPromptExpandSettings from './ai-prompts/AIPromptExpandSettings'
import AIPromptPolishSettings from './ai-prompts/AIPromptPolishSettings'
import AIPromptSummarySettings from './ai-prompts/AIPromptSummarySettings'
import AIPromptWorldSettings from './ai-prompts/AIPromptWorldSettings'
import AIPromptCharacterSettings from './ai-prompts/AIPromptCharacterSettings'
import AIPromptInspirationSettings from './ai-prompts/AIPromptInspirationSettings'
import AIInspiration from './AIInspiration'
import CharacterManager from './CharacterManager'
import GlobalWritingTracker from './GlobalWritingTracker'
import NovelDashboard from './NovelDashboard'
import { useAuthStore } from '@/store/authStore'
import AIPromptOverview from './ai-prompts/AIPromptOverview'
import AIPromptOutlineWriting from './ai-prompts/AIPromptOutlineWriting'
import APIKeySettings from './APIKeySettings'
import UserProfileModal from './UserProfileModal'

const { Header, Content } = Layout
const { Title } = Typography

interface Novel {
  id: string
  title: string
  slug: string
  updated_at: string
  meta: any
}

export default function MainApp() {
  const { message } = App.useApp()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [navWidth, setNavWidth] = useState(280)
  const [cacheRetentionDays, setCacheRetentionDays] = useState(15)
  const [isClearingCache, setIsClearingCache] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [cleanupSummary, setCleanupSummary] = useState<{
    novels: number
    deletedFiles: number
    freedBytes: number
    deletedVersions: number
    prunedBackupVersions: number
  } | null>(null)
  const navWidthRef = useRef(280)

  const startNavResize = (e: React.MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = navWidthRef.current
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(180, Math.min(480, startWidth + ev.clientX - startX))
      navWidthRef.current = next
      setNavWidth(next)
    }
    const onUp = () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }
  const [selectedNovel, setSelectedNovel] = useState<Novel | null>(null)
  const [currentView, setCurrentView] = useState<
    'novels' | 'editor' | 'characters' | 'outlines' | 'timeline' | 'world' | 'power' | 'ai-world' | 'writing-tracker' | 'dashboard' |
    'prompts' | 'inspiration' | 'system-maintenance' | 'api-keys' |
    'prompts-expand' | 'prompts-polish' | 'prompts-summary' | 'prompts-world' | 'prompts-character' | 'prompts-overview' |
    'prompts-outline-writing' | 'prompts-outline'
  >('novels')
  const { logout, user, token } = useAuthStore()

  const handleSelectNovel = (novel: Novel) => {
    setSelectedNovel(novel)
    setCurrentView('editor')
  }

  const handleCreateNovel = () => {
    setSelectedNovel(null)
    setCurrentView('novels')
  }

  const handleLogout = () => {
    logout()
    message.success('已退出登录')
  }

  const formatBytes = (bytes: number) => {
    if (!bytes) return '0 B'
    const units = ['B', 'KB', 'MB', 'GB', 'TB']
    const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
    return `${(bytes / Math.pow(1024, index)).toFixed(index === 0 ? 0 : 2)} ${units[index]}`
  }

  const handleClearAllCache = async () => {
    if (isClearingCache) return
    let hideLoading: (() => void) | undefined
    try {
      setIsClearingCache(true)
      hideLoading = message.loading(`正在清理 ${cacheRetentionDays} 天前的版本缓存...`, 0)

      // 获取所有小说ID
      const novelsResponse = await fetch('/api/novels', {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      })

      if (novelsResponse.ok) {
        const novelsData = await novelsResponse.json()
        if (novelsData.ok && novelsData.data && novelsData.data.novels) {
          const novels = novelsData.data.novels
          let cleanedCount = 0
          let deletedFiles = 0
          let freedBytes = 0
          let deletedVersions = 0
          let prunedBackupVersions = 0

          for (const novel of novels) {
            try {
              const clearResponse = await fetch(`/api/sync/clear-cache?novel_id=${encodeURIComponent(novel.id)}&older_than_days=${cacheRetentionDays}`, {
                method: 'POST',
                headers: {
                  'Authorization': `Bearer ${token}`,
                  'Content-Type': 'application/json'
                }
              })

              if (clearResponse.ok) {
                const clearData = await clearResponse.json()
                if (clearData.ok) {
                  cleanedCount++
                  deletedFiles += clearData.data?.deleted_files || 0
                  freedBytes += clearData.data?.freed_bytes || 0
                  deletedVersions += clearData.data?.version_result?.deleted_versions || 0
                  prunedBackupVersions += clearData.data?.version_result?.pruned_backup_versions || 0
                }
              }
            } catch (e) {
              console.error(`清理小说 ${novel.id} 缓存失败:`, e)
            }
          }

          setCleanupSummary({
            novels: cleanedCount,
            deletedFiles,
            freedBytes,
            deletedVersions,
            prunedBackupVersions,
          })
          message.success(`缓存清理完成：${deletedFiles} 个文件，释放 ${formatBytes(freedBytes)}`)
        } else {
          message.error('获取小说列表失败')
        }
      } else {
        message.error('获取小说列表失败')
      }
    } catch (e) {
      console.error('清理缓存失败:', e)
      message.error('清理缓存失败')
    } finally {
      hideLoading?.()
      setIsClearingCache(false)
    }
  }

  const userMenuItems = [
    {
      key: 'profile',
      icon: <UserOutlined />,
      label: '个人资料',
      onClick: () => setProfileOpen(true)
    },
    {
      key: 'settings',
      icon: <SettingOutlined />,
      label: '设置'
    },
    {
      type: 'divider' as const
    },
    {
      key: 'logout',
      icon: <LogoutOutlined />,
      label: '退出登录',
      onClick: handleLogout
    }
  ]

  const fixedWorkspaceViews = ['editor', 'outlines'].includes(currentView)

  const renderContent = () => {
    switch (currentView) {
      case 'novels':
        return (
          <NovelList
            onSelectNovel={handleSelectNovel}
            onCreateNovel={handleCreateNovel}
          />
        )
      case 'editor':
        return selectedNovel ? (
          <ChapterEditor
            novelId={selectedNovel.id}
            novelTitle={selectedNovel.title}
          />
        ) : (
          <div className="text-center py-12">
            <Title level={4} className="text-gray-500">
              请先选择一个小说进行编辑
            </Title>
          </div>
        )
      case 'characters':
        return selectedNovel ? (
          <CharacterManager novelId={selectedNovel.id} />
        ) : (
          <div className="text-center py-12">
            <Title level={4} className="text-gray-500">
              请先选择一个小说管理角色
            </Title>
          </div>
        )
      case 'outlines':
        return selectedNovel ? (
          <OutlineManager novelId={selectedNovel.id} />
        ) : (
          <div className="text-center py-12">
            <Title level={4} className="text-gray-500">
              请先选择一个小说管理大纲
            </Title>
          </div>
        )
      case 'timeline':
        return selectedNovel ? (
          <TimelinePanel novelId={selectedNovel.id} />
        ) : (
          <div className="text-center py-12">
            <Title level={4} className="text-gray-500">
              请先选择一个小说管理时间线
            </Title>
          </div>
        )
      case 'world':
        return selectedNovel ? (
          <WorldMapPanel novelId={selectedNovel.id} />
        ) : (
          <div className="text-center py-12">
            <Title level={4} className="text-gray-500">
              请先选择一个小说管理世界观
            </Title>
          </div>
        )
      case 'prompts-outline-writing':
        return (
          <div className="max-w-4xl mx-auto">
            <AIPromptOutlineWriting novelId={selectedNovel?.id} />
          </div>
        )
      // 大纲生成入口已取消
      case 'power':
        return selectedNovel ? (
          <PowerSystemPanel novelId={selectedNovel.id} />
        ) : (
          <div className="text-center py-12">
            <Title level={4} className="text-gray-500">
              请先选择一个小说管理力量体系
            </Title>
          </div>
        )
      case 'ai-world':
        return selectedNovel ? (
          <AIWorldPanel novelId={selectedNovel.id} />
        ) : (
          <div className="text-center py-12">
            <Title level={4} className="text-gray-500">
              请先选择一个小说使用AI生成
            </Title>
          </div>
        )
      case 'writing-tracker':
        return (
          <div className="max-w-6xl mx-auto">
            <GlobalWritingTracker />
          </div>
        )
      case 'api-keys':
        return (
          <div className="max-w-6xl mx-auto">
            <APIKeySettings />
          </div>
        )
      case 'prompts':
        return (
          <AIPromptManager />
        )
      case 'prompts-expand':
        return (<div className="max-w-4xl mx-auto"><AIPromptExpandSettings /></div>)
      case 'prompts-polish':
        return (<div className="max-w-4xl mx-auto"><AIPromptPolishSettings /></div>)
      case 'prompts-summary':
        return (<div className="max-w-4xl mx-auto"><AIPromptSummarySettings /></div>)
      case 'prompts-world':
        return (<div className="max-w-4xl mx-auto"><AIPromptWorldSettings /></div>)
      case 'prompts-character':
        return (<div className="max-w-4xl mx-auto"><AIPromptCharacterSettings /></div>)
      case 'prompts-overview':
        return (
          <div className="max-w-4xl mx-auto">
            <AIPromptOverview />
          </div>
        )
      case 'inspiration':
        return (
          <div className="max-w-4xl mx-auto">
            <AIInspiration />
          </div>
        )
      case 'system-maintenance':
        return (
          <div className="max-w-4xl mx-auto p-6">
            <div className="bg-white rounded-lg shadow p-6">
              <Title level={3} className="mb-6">
                <ToolOutlined className="mr-2" />
                系统维护
              </Title>

              <div className="space-y-6">
                <div className="border rounded-lg p-4">
                  <Title level={4} className="mb-4">
                    <DeleteOutlined className="mr-2 text-red-500" />
                    缓存管理
                  </Title>
                  <p className="text-gray-600 mb-4">
                    清理系统缓存可以解决文件同步问题，释放存储空间，提高系统性能。
                  </p>
                  <Space align="center" wrap>
                    <span className="text-sm">清理早于</span>
                    <InputNumber
                      min={0}
                      max={3650}
                      value={cacheRetentionDays}
                      onChange={(value) => {
                        if (typeof value === 'number') setCacheRetentionDays(value)
                      }}
                      addonAfter="天"
                      style={{ width: 120 }}
                    />
                    <span className="text-sm">的过往版本文件</span>
                    <Button
                      type="primary"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={handleClearAllCache}
                      loading={isClearingCache}
                      size="large"
                    >
                      清理缓存
                    </Button>
                  </Space>
                  <div className="mt-2 text-sm text-gray-500">
                    0 天表示清理所有已生成的版本与缓存文件
                  </div>
                  {cleanupSummary && (
                    <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                      <div>小说数量：{cleanupSummary.novels}</div>
                      <div>删除文件：{cleanupSummary.deletedFiles}</div>
                      <div>版本快照：{cleanupSummary.deletedVersions}</div>
                      <div>备份条目：{cleanupSummary.prunedBackupVersions}</div>
                      <div className="col-span-2">释放空间：{formatBytes(cleanupSummary.freedBytes)}</div>
                    </div>
                  )}
                </div>

                <div className="border rounded-lg p-4">
                  <Title level={4} className="mb-4">
                    <ToolOutlined className="mr-2 text-blue-500" />
                    系统信息
                  </Title>
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <span className="font-medium">当前用户：</span>
                      <span>{user?.email || '未知'}</span>
                    </div>
                    <div>
                      <span className="font-medium">登录时间：</span>
                      <span>{new Date().toLocaleString('zh-CN')}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )
      case 'dashboard':
        return selectedNovel ? (
          <div className="max-w-4xl mx-auto">
            <NovelDashboard novelId={selectedNovel.id} />
          </div>
        ) : (
          <div className="text-center py-12">
            <Title level={4} className="text-gray-500">
              请先选择一个小说查看总览
            </Title>
          </div>
        )
      default:
        return null
    }
  }

  const menuItems = [
    {
      key: 'novels',
      icon: <BookOutlined />,
      label: '小说管理',
      onClick: () => {
        setCurrentView('novels')
        setSelectedNovel(null)
      }
    },
    {
      key: 'system-maintenance',
      icon: <ToolOutlined />,
      label: '系统维护',
      children: [
        {
          key: 'clear-cache',
          icon: <DeleteOutlined />,
          label: '缓存清理',
          onClick: () => setCurrentView('system-maintenance')
        }
      ]
    },
    {
      key: 'writing-tracker',
      icon: <TrophyOutlined />,
      label: '写作目标追踪',
      onClick: () => setCurrentView('writing-tracker')
    },
    {
      key: 'prompts',
      icon: <RobotOutlined />,
      label: 'AI 提示词',
      children: [
        { key: 'api-keys', icon: <ApiOutlined />, label: 'API-key', onClick: () => setCurrentView('api-keys') },
        { key: 'prompts-expand', label: '扩写', onClick: () => setCurrentView('prompts-expand') },
        { key: 'prompts-polish', label: '润色', onClick: () => setCurrentView('prompts-polish') },
        { key: 'prompts-summary', label: '章节概要', onClick: () => setCurrentView('prompts-summary') },
        { key: 'prompts-world', label: '世界观', onClick: () => setCurrentView('prompts-world') },
        { key: 'prompts-outline-writing', label: '大纲编写', onClick: () => setCurrentView('prompts-outline-writing') },
        // 大纲生成入口移除，避免重复
        { key: 'prompts-character', label: '角色设计', onClick: () => setCurrentView('prompts-character') },
        { key: 'prompts-all', label: '总览', onClick: () => setCurrentView('prompts-overview') },
      ]
    },
    {
      key: 'inspiration',
      icon: <RobotOutlined />,
      label: 'AI 灵感',
      onClick: () => setCurrentView('inspiration')
    },
    ...(selectedNovel ? [
      {
        key: 'editor',
        icon: <BookOutlined />,
        label: `编辑: ${selectedNovel.title}`,
        onClick: () => setCurrentView('editor')
      },
      {
        key: 'dashboard',
        icon: <BookOutlined />,
        label: '小说总览',
        onClick: () => setCurrentView('dashboard')
      },
      {
        key: 'outlines',
        icon: <BookOutlined />,
        label: '大纲管理',
        children: [
          { key: 'outlines-main', label: '大纲管理', onClick: () => setCurrentView('outlines') },
          { key: 'outlines-timeline', label: '时间线管理', onClick: () => setCurrentView('timeline') },
          { key: 'outlines-world', label: '世界观管理', onClick: () => setCurrentView('world') },
          { key: 'outlines-power', label: '力量体系', onClick: () => setCurrentView('power') },
          { key: 'outlines-ai', label: 'AI生成', onClick: () => setCurrentView('ai-world') }
        ]
      },
      {
        key: 'characters',
        icon: <UserOutlined />,
        label: '角色管理',
        onClick: () => setCurrentView('characters')
      }
    ] : [])
  ]

  return (
    <Layout className="h-screen" style={{ flexDirection: 'row' }}>
      <div
        className="hidden md:block"
        style={{
          width: collapsed ? 80 : navWidth,
          minWidth: collapsed ? 80 : navWidth,
          flexShrink: 0,
          position: 'relative',
          height: '100%',
          overflow: 'hidden',
          background: 'white',
          borderRight: '1px solid #f0f0f0',
        }}
      >
        <div className="p-4 border-b">
          <Title level={4} className="!mb-0 text-center">
            {collapsed ? 'NE' : 'Novel Edit'}
          </Title>
        </div>

        <Menu
          mode="inline"
          inlineCollapsed={collapsed}
          selectedKeys={[currentView]}
          items={menuItems}
          className="border-0"
        />
        {!collapsed && (
          <div
            style={{
              position: 'absolute',
              right: 0,
              top: 0,
              bottom: 0,
              width: 4,
              cursor: 'col-resize',
              zIndex: 10,
            }}
            onMouseDown={startNavResize}
            onMouseEnter={e => (e.currentTarget.style.background = '#bfdbfe')}
            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
          />
        )}
      </div>

      <Drawer
        title="Novel Edit"
        placement="left"
        width={300}
        open={mobileNavOpen}
        onClose={() => setMobileNavOpen(false)}
        styles={{ body: { padding: 0 } }}
      >
        <Menu
          mode="inline"
          selectedKeys={[currentView]}
          items={menuItems}
          className="border-0"
          onClick={({ key }) => {
            if (!['system-maintenance', 'prompts', 'outlines'].includes(String(key))) {
              setMobileNavOpen(false)
            }
          }}
        />
      </Drawer>

      <Layout style={{ flex: 1, minWidth: 0, height: '100%', overflow: 'hidden' }}>
        <Header className="bg-white border-b px-2 md:px-4 flex items-center justify-between mobile-app-header">
          <div className="flex min-w-0 items-center">
            <Button
              type="text"
              icon={<MenuUnfoldOutlined />}
              onClick={() => setMobileNavOpen(true)}
              className="mr-2 md:hidden"
            />
            <Button
              type="text"
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setCollapsed(!collapsed)}
              className="mr-4 hidden md:inline-flex"
            />

            {selectedNovel && (
              <div className="flex min-w-0 items-center">
                <BookOutlined className="mr-2 text-blue-600" />
                <Title level={4} className="!mb-0 truncate mobile-app-title">
                  {selectedNovel.title}
                </Title>
              </div>
            )}
          </div>

          <Space>
            <Dropdown
              menu={{ items: userMenuItems }}
              placement="bottomRight"
              trigger={['click']}
            >
              <Button type="text" className="flex items-center">
                <Avatar src={user?.avatar_url || undefined} icon={<UserOutlined />} className="mr-2" />
                <span className="hidden sm:inline">{user?.nickname || user?.email || '用户'}</span>
              </Button>
            </Dropdown>
          </Space>
        </Header>

        <Content className={`p-3 md:p-6 bg-gray-50 ${fixedWorkspaceViews ? 'overflow-hidden' : 'overflow-auto'}`} style={{
          flex: 1,
          minHeight: 0
        }}>
          {renderContent()}
        </Content>
      </Layout>
      <UserProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />
    </Layout>
  )
}
