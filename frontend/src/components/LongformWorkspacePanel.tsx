'use client'

import { useEffect, useState } from 'react'
import { App, Button, Card, Col, List, Modal, Row, Space, Statistic, Tag, Typography, Input } from 'antd'
import { EditOutlined, ReloadOutlined, SafetyCertificateOutlined } from '@ant-design/icons'
import { useAuthStore } from '@/store/authStore'

const { Text, Paragraph } = Typography
const { TextArea } = Input

interface TruthFile {
  key: string
  label: string
  description: string
  entries_key: string
  status: 'ready' | 'missing' | 'invalid'
  entry_count: number
  updated_at: string
  path: string
  data: Record<string, unknown>
  error?: string
}

interface Workspace {
  truth_files: TruthFile[]
  metrics: {
    truth_files_ready: number
    truth_files_total: number
    contracts_total: number
    commits_total: number
    accepted_commits: number
    rejected_commits: number
    blocking_issues: number
    acceptance_rate: number | null
  }
}

interface LongformWorkspacePanelProps {
  novelId: string
  refreshToken?: number
}

export default function LongformWorkspacePanel({ novelId, refreshToken = 0 }: LongformWorkspacePanelProps) {
  const { token } = useAuthStore()
  const { message } = App.useApp()
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editingTruth, setEditingTruth] = useState<TruthFile | null>(null)
  const [truthText, setTruthText] = useState('')

  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json'
  }

  const request = async (path: string, init?: RequestInit) => {
    const response = await fetch(`/api/longform/${path}`, { headers, ...init })
    const result = await response.json()
    if (!response.ok || !result.ok) {
      throw new Error(result.error?.msg || '请求失败')
    }
    return result.data
  }

  const loadWorkspace = async () => {
    try {
      setLoading(true)
      setWorkspace(await request(`workspace/${encodeURIComponent(novelId)}`))
    } catch (error: any) {
      message.error(error.message || '读取长篇工作台失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadWorkspace()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [novelId, refreshToken])

  const initializeWorkspace = async () => {
    try {
      setLoading(true)
      setWorkspace(await request(`workspace/${encodeURIComponent(novelId)}/initialize`, { method: 'POST' }))
      message.success('事实文件已初始化')
    } catch (error: any) {
      message.error(error.message || '初始化事实文件失败')
    } finally {
      setLoading(false)
    }
  }

  const openEditor = (truthFile: TruthFile) => {
    setEditingTruth(truthFile)
    setTruthText(JSON.stringify(truthFile.data, null, 2))
  }

  const saveTruth = async () => {
    if (!editingTruth) return
    let data: Record<string, unknown>
    try {
      data = JSON.parse(truthText)
    } catch {
      message.error('请输入合法 JSON')
      return
    }

    try {
      setSaving(true)
      await request(`truth/${encodeURIComponent(novelId)}/${editingTruth.key}`, {
        method: 'PUT',
        body: JSON.stringify({ data })
      })
      setEditingTruth(null)
      await loadWorkspace()
      message.success(`${editingTruth.label}已保存`)
    } catch (error: any) {
      message.error(error.message || '保存事实文件失败')
    } finally {
      setSaving(false)
    }
  }

  const metrics = workspace?.metrics
  const statusTag = (status: TruthFile['status']) => {
    if (status === 'ready') return <Tag color="green">已就绪</Tag>
    if (status === 'invalid') return <Tag color="red">格式错误</Tag>
    return <Tag>未初始化</Tag>
  }

  return (
    <div className="space-y-3">
      <Card
        size="small"
        title={<span><SafetyCertificateOutlined className="mr-2" />长篇状态</span>}
        extra={(
          <Space>
            <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={loadWorkspace}>刷新</Button>
            <Button size="small" type="primary" loading={loading} onClick={initializeWorkspace}>初始化事实文件</Button>
          </Space>
        )}
      >
        <Row gutter={[8, 8]}>
          <Col span={8}>
            <Statistic title="事实文件" value={`${metrics?.truth_files_ready || 0}/${metrics?.truth_files_total || 0}`} />
          </Col>
          <Col span={8}>
            <Statistic title="审计通过" value={metrics?.accepted_commits || 0} suffix={`/ ${metrics?.commits_total || 0}`} />
          </Col>
          <Col span={8}>
            <Statistic title="阻断问题" value={metrics?.blocking_issues || 0} valueStyle={{ color: metrics?.blocking_issues ? '#cf1322' : undefined }} />
          </Col>
        </Row>
      </Card>

      <List
        size="small"
        loading={loading}
        dataSource={workspace?.truth_files || []}
        renderItem={(item) => (
          <List.Item
            actions={[
              <Button key="edit" type="link" size="small" icon={<EditOutlined />} onClick={() => openEditor(item)}>
                编辑
              </Button>
            ]}
          >
            <List.Item.Meta
              title={<Space>{item.label}{statusTag(item.status)}<Text type="secondary">{item.entry_count} 条</Text></Space>}
              description={(
                <>
                  <Paragraph className="!mb-0" ellipsis={{ rows: 2 }}>{item.description}</Paragraph>
                  {item.error && <Text type="danger">{item.error}</Text>}
                </>
              )}
            />
          </List.Item>
        )}
      />

      <Modal
        title={editingTruth ? `编辑：${editingTruth.label}` : '编辑事实文件'}
        open={Boolean(editingTruth)}
        width={760}
        okText="校验并保存"
        confirmLoading={saving}
        onOk={saveTruth}
        onCancel={() => setEditingTruth(null)}
      >
        <Paragraph type="secondary">
          顶层必须是 JSON 对象，`{editingTruth?.entries_key || 'entries'}` 必须是数组。保存前会自动创建历史快照。
        </Paragraph>
        <TextArea value={truthText} onChange={(event) => setTruthText(event.target.value)} rows={22} spellCheck={false} />
      </Modal>
    </div>
  )
}
