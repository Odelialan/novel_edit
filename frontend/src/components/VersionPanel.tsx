'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, List, Button, Typography, Space, Tag, App } from 'antd'
import { HistoryOutlined, ReloadOutlined, RollbackOutlined } from '@ant-design/icons'
import { useAuthStore } from '@/store/authStore'

const { Text } = Typography

interface VersionInfo {
  version_id: string
  timestamp: string
  original_file: string
  snapshot_file: string
  version_type?: 'autosave' | 'manual' | string
}

interface VersionPanelProps {
  novelId: string
  originalFile?: string
  limit?: number
  compact?: boolean
  refreshKey?: string
  onRestored?: () => void | Promise<void>
}

export default function VersionPanel({
  novelId,
  originalFile,
  limit = 20,
  compact = false,
  refreshKey,
  onRestored,
}: VersionPanelProps) {
  const { token } = useAuthStore()
  const { message } = App.useApp()
  const [loading, setLoading] = useState(false)
  const [versions, setVersions] = useState<VersionInfo[]>([])
  const headers = useMemo(
    () => ({ 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }),
    [token]
  )

  const load = useCallback(async () => {
    try {
      setLoading(true)
      const params = new URLSearchParams({ limit: String(limit) })
      if (originalFile) params.set('original_file', originalFile)
      params.set('version_type', 'autosave')
      const res = await fetch(`/api/novels/${encodeURIComponent(novelId)}/versions?${params.toString()}`, { headers })
      const result = await res.json()
      if (res.ok && result.ok) {
        setVersions(result.data?.versions || [])
      } else {
        message.error(result.error?.msg || '加载版本失败')
      }
    } catch {
      message.error('加载版本失败')
    } finally {
      setLoading(false)
    }
  }, [headers, limit, message, novelId, originalFile])

  useEffect(() => {
    load()
  }, [load, refreshKey])

  const restore = async (versionId: string) => {
    try {
      setLoading(true)
      const res = await fetch(
        `/api/novels/${encodeURIComponent(novelId)}/versions/${encodeURIComponent(versionId)}/restore`,
        { method: 'POST', headers }
      )
      const result = await res.json()
      if (res.ok && result.ok) {
        message.success('已恢复版本')
        await onRestored?.()
        await load()
      } else {
        message.error(result.error?.msg || '恢复失败')
      }
    } catch {
      message.error('恢复失败')
    } finally {
      setLoading(false)
    }
  }

  const versionList = (
    <List
      loading={loading}
      size="small"
      dataSource={versions}
      locale={{ emptyText: '当前文件还没有历史版本' }}
      renderItem={(version) => (
        <List.Item
          actions={[
            <Button
              key="restore"
              type="text"
              size="small"
              icon={<RollbackOutlined />}
              title="恢复此版本"
              onClick={() => restore(version.version_id)}
            />,
          ]}
        >
          <List.Item.Meta
            title={
              <Text ellipsis={{ tooltip: version.snapshot_file }} style={{ maxWidth: compact ? 240 : 520 }}>
                {version.snapshot_file}
              </Text>
            }
            description={
              <Space size={[4, 4]} wrap>
                <Tag color={version.version_type === 'autosave' ? 'blue' : 'green'}>
                  {version.version_type === 'autosave' ? '自动保存' : '手动保存'}
                </Tag>
                <Text type="secondary">{new Date(version.timestamp).toLocaleString('zh-CN')}</Text>
              </Space>
            }
          />
        </List.Item>
      )}
    />
  )

  if (compact) {
    return (
      <div>
        <div className="mb-2 flex items-center justify-between">
          <Text strong><HistoryOutlined className="mr-2" />当前文件最近版本</Text>
          <Button type="text" size="small" icon={<ReloadOutlined />} title="刷新版本" onClick={load} />
        </div>
        {versionList}
      </div>
    )
  }

  return (
    <Card
      title={<span><HistoryOutlined className="mr-2" />版本管理</span>}
      size="small"
      extra={<Button size="small" icon={<ReloadOutlined />} onClick={load}>刷新</Button>}
    >
      {versionList}
    </Card>
  )
}
