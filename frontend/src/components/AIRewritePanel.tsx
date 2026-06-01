'use client'

import { useEffect, useMemo, useState } from 'react'
import { Card, Form, Input, Select, Button, Space, App } from 'antd'
import { SendOutlined, DownloadOutlined } from '@ant-design/icons'
import { useAuthStore } from '@/store/authStore'

const { TextArea } = Input

interface EditorApi {
  getSelectedText: () => string
  replaceSelection: (text: string) => void
  insertAtCursor: (text: string) => void
}

interface AIRewritePanelProps {
  novelId: string
  editorApi?: EditorApi | null
}

export default function AIRewritePanel({ novelId, editorApi }: AIRewritePanelProps) {
  const { token } = useAuthStore()
  const { message } = App.useApp()
  const headers = useMemo(() => ({ 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }), [token])
  const [form] = Form.useForm()
  const [output, setOutput] = useState('')
  const [loading, setLoading] = useState(false)
  useEffect(() => { loadDefault() }, [novelId])

  const loadDefault = async () => {
    try {
      form.setFieldsValue({ mode: 'paragraph', other: '', input: (editorApi?.getSelectedText?.() || '') })
    } catch (error) {
      console.error('加载默认值失败:', error)
    }
  }


  const run = async () => {
    try {
      const v = await form.validateFields()
      setLoading(true)
      const input = v.input || editorApi?.getSelectedText?.() || ''
      if (!(input || '').trim()) { message.warning('请输入文本或选择编辑器文本'); setLoading(false); return }

      // 改写润色功能只进行润色处理
      const res = await fetch('/api/ai/polish', { method: 'POST', headers, body: JSON.stringify({
        novel_id: novelId,
        text: input,
        other_input: v.other || '',
        preserve_content: true,
        mode: v.mode || 'paragraph'
      }) })
      const j = await res.json(); if (res.ok && j.ok) setOutput(j.data?.result_text || ''); else message.error(j.error?.msg || '润色失败')
    } catch {} finally { setLoading(false) }
  }

  const applyToEditor = () => {
    if (!output) return
    if (editorApi?.getSelectedText?.()) editorApi.replaceSelection(output)
    else editorApi?.insertAtCursor?.(`\n${output}\n`)
    message.success('已写入编辑器')
  }

  return (
    <Card title="改写润色" extra={<Space>
      <Button type="primary" icon={<SendOutlined />} onClick={run} loading={loading}>生成</Button>
      <Button icon={<DownloadOutlined />} onClick={applyToEditor} disabled={!output}>写入编辑器</Button>
    </Space>}>
      <Form form={form} layout="vertical" initialValues={{ mode: 'paragraph' }}>
        <Form.Item name="mode" label="模式">
          <Select options={[{ label: '段落润色', value: 'paragraph' }, { label: '全文润色', value: 'full_text' }]} />
        </Form.Item>
        <Form.Item name="other" label="其他要求（可选）">
          <TextArea rows={3} placeholder="例如：现代背景融合仙侠，不超过现代科技；仙侠占比>70%。" />
        </Form.Item>
        <Form.Item name="input" label="输入文本（留空则使用编辑器选区）">
          <TextArea rows={4} placeholder="在此粘贴句子/段落，或直接在左侧编辑器选区" />
        </Form.Item>
      </Form>

      <div className="mt-3">
        <TextArea rows={8} value={output} readOnly placeholder="生成结果显示在此" />
      </div>
    </Card>
  )
}
