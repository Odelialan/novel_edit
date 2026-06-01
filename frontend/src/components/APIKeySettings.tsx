'use client'

import { useEffect, useMemo, useState } from 'react'
import { App, Button, Card, Checkbox, Col, Divider, Form, Input, Row, Select, Space, Tabs, Tag, Typography } from 'antd'
import { PlusOutlined, SettingOutlined, CloseOutlined } from '@ant-design/icons'
import { api } from '@/lib/api'

const { Text, Title } = Typography

type WireApi = 'responses' | 'chat' | 'anthropic'
type AuthScheme = 'bearer' | 'x-api-key' | 'none'
type ApiFormat = 'openai-compatible' | 'gemini'

interface ModelProfile {
  id: string
  name: string
  apiFormat: ApiFormat
  provider: string
  model: string
  baseUrl: string
  wireApi: WireApi
  authScheme: AuthScheme
  reasoningEffort: string
  disableResponseStorage: boolean
  apiKey?: string
  apiKeyMasked?: string | null
  hasApiKey?: boolean
  copyApiKeyFromProfileId?: string
}

interface ModelConfigState {
  activeProfileId: string
  profiles: ModelProfile[]
}

interface ModelConnectionEntry {
  key: string
  profile: ModelProfile
  profiles: ModelProfile[]
  models: string[]
}

function createEmptyModelProfile(): ModelProfile {
  return {
    id: `custom-${Date.now().toString(36)}`,
    name: '',
    apiFormat: 'openai-compatible',
    provider: 'custom',
    model: '',
    baseUrl: '',
    wireApi: 'chat',
    authScheme: 'bearer',
    reasoningEffort: 'high',
    disableResponseStorage: true,
    apiKey: '',
    hasApiKey: false,
    apiKeyMasked: null,
  }
}

function normalizeBaseUrl(baseUrl: string) {
  return String(baseUrl || '').trim().replace(/\/$/, '')
}

function profileConnectionKey(profile: Pick<ModelProfile, 'apiFormat' | 'provider' | 'baseUrl' | 'wireApi' | 'authScheme' | 'reasoningEffort' | 'disableResponseStorage'>) {
  return [
    profile.apiFormat || 'openai-compatible',
    profile.provider || '',
    normalizeBaseUrl(profile.baseUrl),
    profile.wireApi || '',
    profile.authScheme || '',
    profile.reasoningEffort || '',
    String(Boolean(profile.disableResponseStorage)),
  ].join('|')
}

function sameModelConnection(a: ModelProfile, b: ModelProfile) {
  return profileConnectionKey(a) === profileConnectionKey(b)
}

function uniqueModelNames(models: string[]) {
  const seen = new Set<string>()
  const result: string[] = []
  models.forEach((model) => {
    const value = model.trim()
    if (!value || seen.has(value)) return
    seen.add(value)
    result.push(value)
  })
  return result
}

function groupModelConnections(profiles: ModelProfile[]): ModelConnectionEntry[] {
  const entries = new Map<string, ModelConnectionEntry>()
  profiles.forEach((profile) => {
    const key = profileConnectionKey(profile)
    const entry = entries.get(key)
    if (entry) {
      entry.profiles.push(profile)
      entry.models = uniqueModelNames([...entry.models, profile.model])
      return
    }
    entries.set(key, {
      key,
      profile,
      profiles: [profile],
      models: uniqueModelNames([profile.model]),
    })
  })
  return Array.from(entries.values())
}

function modelNamesForProfile(profile: ModelProfile, profiles: ModelProfile[]) {
  const models = profiles
    .filter((item) => sameModelConnection(item, profile))
    .map((item) => item.model)
  return uniqueModelNames([profile.model, ...models, '']).filter((model, index, items) => model || items.length === 1)
}

function modelDisplayName(profile: ModelProfile) {
  return profile.model || profile.name || '未命名模型'
}

function modelConnectionDisplayName(entry: ModelConnectionEntry) {
  const label = entry.profile.name && entry.profile.name !== entry.profile.model
    ? entry.profile.name
    : entry.profile.provider || 'custom'
  return `${label} · ${entry.models.length} model${entry.models.length > 1 ? 's' : ''}`
}

export default function APIKeySettings() {
  const { message } = App.useApp()
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [modelConfig, setModelConfig] = useState<ModelConfigState | null>(null)
  const [modelDraft, setModelDraft] = useState<ModelProfile>(() => createEmptyModelProfile())
  const [modelListDraft, setModelListDraft] = useState<string[]>([''])

  const activeModelProfile = useMemo(() => {
    return modelConfig?.profiles.find((profile) => profile.id === modelConfig.activeProfileId) || modelConfig?.profiles[0] || null
  }, [modelConfig])

  const modelConnectionEntries = useMemo(() => {
    return groupModelConnections(modelConfig?.profiles || [])
  }, [modelConfig?.profiles])

  useEffect(() => {
    reloadModelConfig()
  }, [])

  async function reloadModelConfig() {
    setLoading(true)
    try {
      const response = await api.get('/config/models')
      const payload = response.data?.data
      if (!payload || !Array.isArray(payload.profiles)) {
        throw new Error('模型配置响应无效')
      }
      const nextConfig: ModelConfigState = {
        activeProfileId: payload.activeProfileId || payload.profiles[0]?.id || '',
        profiles: payload.profiles,
      }
      setModelConfig(nextConfig)
      const active = nextConfig.profiles.find((profile) => profile.id === nextConfig.activeProfileId) || nextConfig.profiles[0]
      if (active) setModelEditorDraft(active, nextConfig.profiles)
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载模型配置失败')
    } finally {
      setLoading(false)
    }
  }

  function setModelEditorDraft(profile: ModelProfile, profiles = modelConfig?.profiles || []) {
    setModelDraft({ ...profile, apiKey: '' })
    setModelListDraft(modelNamesForProfile(profile, profiles))
  }

  function startNewModelProfile() {
    const nextDraft = createEmptyModelProfile()
    setModelDraft(nextDraft)
    setModelListDraft([''])
  }

  async function switchModelProfile(profileId: string) {
    if (!profileId || profileId === modelConfig?.activeProfileId) return
    try {
      const response = await api.patch('/config/models/active', { activeProfileId: profileId })
      const payload = response.data?.data
      if (!payload || !Array.isArray(payload.profiles)) {
        throw new Error('模型切换响应无效')
      }
      setModelConfig({ activeProfileId: payload.activeProfileId, profiles: payload.profiles })
      const active = payload.profiles.find((profile: ModelProfile) => profile.id === payload.activeProfileId)
      if (active) setModelEditorDraft(active, payload.profiles)
      message.success('模型已切换')
    } catch (error) {
      message.error(error instanceof Error ? error.message : '模型切换失败')
    }
  }

  async function saveModelDraft() {
    const modelNames = uniqueModelNames(modelListDraft)
    const primaryModelName = modelDraft.model.trim() && modelNames.includes(modelDraft.model.trim())
      ? modelDraft.model.trim()
      : modelNames[0] || ''
    const draft: ModelProfile = {
      ...modelDraft,
      id: modelDraft.id || `custom-${Date.now().toString(36)}`,
      name: modelDraft.name.trim(),
      provider: modelDraft.provider.trim() || 'custom',
      model: primaryModelName,
      baseUrl: normalizeBaseUrl(
        modelDraft.baseUrl || (modelDraft.apiFormat === 'gemini' ? 'https://generativelanguage.googleapis.com' : '')
      ),
    }

    if (!draft.baseUrl || !modelNames.length) {
      message.error('base_url 和 model list 不能为空')
      return
    }

    const profiles = modelConfig?.profiles || []
    const sourceProfile = profiles.find((profile) => profile.id === draft.id) || null
    const sourceConnection = sourceProfile || draft
    const groupProfiles = profiles.filter((profile) => sameModelConnection(profile, sourceConnection))
    const otherProfiles = profiles.filter((profile) => {
      if (!sameModelConnection(profile, sourceConnection)) return true
      if (sourceProfile) return false
      return !modelNames.includes(profile.model)
    })
    const existingByModel = new Map(groupProfiles.map((profile) => [profile.model, profile]))
    const generatedProfiles = modelNames.map((modelName, index) => {
      const existing = existingByModel.get(modelName) || (index === 0 ? sourceProfile : null)
      return {
        ...draft,
        id: existing?.id || `custom-${Date.now().toString(36)}-${index}`,
        name: modelName,
        model: modelName,
        apiKey: draft.apiKey || '',
        hasApiKey: existing?.hasApiKey || draft.hasApiKey,
        apiKeyMasked: existing?.apiKeyMasked || draft.apiKeyMasked,
        copyApiKeyFromProfileId: draft.id || sourceProfile?.id,
      }
    })
    const activeDraft = generatedProfiles.find((profile) => profile.model === primaryModelName) || generatedProfiles[0]
    const nextProfiles = [...otherProfiles, ...generatedProfiles]

    setSaving(true)
    try {
      const response = await api.put('/config/models', {
        activeProfileId: activeDraft.id,
        profiles: nextProfiles,
      })
      const payload = response.data?.data
      if (!payload || !Array.isArray(payload.profiles)) {
        throw new Error('保存响应无效')
      }
      setModelConfig({ activeProfileId: payload.activeProfileId, profiles: payload.profiles })
      const active = payload.profiles.find((profile: ModelProfile) => profile.id === payload.activeProfileId)
      if (active) setModelEditorDraft(active, payload.profiles)
      message.success('模型接口配置已保存')
    } catch (error) {
      message.error(error instanceof Error ? error.message : '模型接口配置保存失败')
    } finally {
      setSaving(false)
    }
  }

  function updateModelListDraft(index: number, value: string) {
    setModelListDraft((items) => {
      const next = items.length ? [...items] : ['']
      next[index] = value
      return next
    })
    if (index === 0) {
      setModelDraft((draft) => ({ ...draft, model: value }))
    }
  }

  function addModelListDraftRow() {
    setModelListDraft((items) => [...(items.length ? items : [modelDraft.model || '']), ''])
  }

  function removeModelListDraftRow(index: number) {
    const next = modelListDraft.filter((_, itemIndex) => itemIndex !== index)
    const fallback = next.length ? next : ['']
    setModelListDraft(fallback)
    setModelDraft((draft) => ({ ...draft, model: fallback[0] || '' }))
  }

  function updateApiFormat(apiFormat: ApiFormat) {
    setModelDraft((draft) => {
      if (apiFormat === 'gemini') {
        return {
          ...draft,
          apiFormat,
          provider: draft.provider && draft.provider !== 'custom' ? draft.provider : 'gemini',
          baseUrl: draft.baseUrl || 'https://generativelanguage.googleapis.com',
          authScheme: 'x-api-key',
          wireApi: 'chat',
          model: draft.model || 'gemini-3.5-flash',
        }
      }
      return {
        ...draft,
        apiFormat,
        provider: draft.provider === 'gemini' ? 'custom' : draft.provider,
        authScheme: draft.authScheme === 'x-api-key' ? 'bearer' : draft.authScheme,
        wireApi: draft.wireApi === 'anthropic' ? 'chat' : draft.wireApi,
      }
    })
  }

  return (
    <Card loading={loading} className="api-key-settings">
      <Tabs
        items={[
          {
            key: 'api-key',
            label: 'API-key',
            children: (
              <div>
                <Row gutter={[12, 12]} align="middle">
                  <Col flex="88px">
                    <Text strong>模型</Text>
                  </Col>
                  <Col xs={24} md={8}>
                    <Select
                      value={modelConfig?.activeProfileId || undefined}
                      onChange={switchModelProfile}
                      disabled={!modelConfig?.profiles.length}
                      className="w-full"
                      options={(modelConfig?.profiles || []).map((profile) => ({
                        value: profile.id,
                        label: modelDisplayName(profile),
                      }))}
                    />
                  </Col>
                  <Col>
                    <Button icon={<SettingOutlined />} onClick={() => activeModelProfile && setModelEditorDraft(activeModelProfile)}>
                      接口
                    </Button>
                  </Col>
                  <Col>
                    <Button icon={<PlusOutlined />} onClick={startNewModelProfile}>
                      新增接口
                    </Button>
                  </Col>
                  <Col flex="auto">
                    {activeModelProfile && (
                      <Tag color={activeModelProfile.hasApiKey ? 'green' : 'red'}>
                        {activeModelProfile.model} · {activeModelProfile.hasApiKey ? 'key 已保存' : '缺少 key'}
                      </Tag>
                    )}
                  </Col>
                </Row>

                <Divider />

                <Row gutter={[16, 16]}>
                  <Col xs={24} lg={8}>
                    <Title level={5}>已配置接口</Title>
                    <Space direction="vertical" className="w-full">
                      <Button type="dashed" icon={<PlusOutlined />} onClick={startNewModelProfile} block>
                        新增接口
                      </Button>
                      {modelConnectionEntries.map((entry) => (
                        <Button
                          key={entry.key}
                          type={entry.key === profileConnectionKey(modelDraft) ? 'primary' : 'default'}
                          onClick={() => setModelEditorDraft(entry.profile, modelConfig?.profiles || [])}
                          block
                          className="h-auto text-left"
                        >
                          <div className="w-full py-1">
                            <div className="font-semibold">{modelConnectionDisplayName(entry)}</div>
                            <div className="text-xs opacity-75 truncate">{entry.models.join(' / ')}</div>
                          </div>
                        </Button>
                      ))}
                    </Space>
                  </Col>

                  <Col xs={24} lg={16}>
                    <Form layout="vertical">
                      <Row gutter={12}>
                        <Col xs={24} md={12}>
                          <Form.Item label="接口名称（可选）">
                            <Input value={modelDraft.name} onChange={(event) => setModelDraft({ ...modelDraft, name: event.target.value })} placeholder="默认使用 model" />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item label="Key 格式">
                            <Select
                              value={modelDraft.apiFormat || 'openai-compatible'}
                              onChange={updateApiFormat}
                              options={[
                                { value: 'openai-compatible', label: 'OpenAI-compatible API key' },
                                { value: 'gemini', label: 'Gemini API key' },
                              ]}
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item label="Provider">
                            <Input value={modelDraft.provider} onChange={(event) => setModelDraft({ ...modelDraft, provider: event.target.value })} placeholder="custom" />
                          </Form.Item>
                        </Col>
                      </Row>

                      <Form.Item label="base_url">
                        <Input value={modelDraft.baseUrl} onChange={(event) => setModelDraft({ ...modelDraft, baseUrl: event.target.value })} placeholder="https://api.example.com/v1" />
                      </Form.Item>

                      <Form.Item label="Model list">
                        <Space direction="vertical" className="w-full">
                          {modelListDraft.map((modelName, index) => (
                            <Space.Compact key={index} className="w-full">
                              <Input
                                value={modelName}
                                onChange={(event) => updateModelListDraft(index, event.target.value)}
                                placeholder={index === 0 ? 'qwen3.6-plus' : 'qwen3.6-flash'}
                              />
                              <Button
                                icon={<CloseOutlined />}
                                disabled={modelListDraft.length <= 1}
                                onClick={() => removeModelListDraftRow(index)}
                              />
                            </Space.Compact>
                          ))}
                          <Button icon={<PlusOutlined />} onClick={addModelListDraftRow}>
                            添加模型
                          </Button>
                        </Space>
                      </Form.Item>

                      <Row gutter={12}>
                        <Col xs={24} md={12}>
                          <Form.Item label="api_key">
                            <Input.Password
                              value={modelDraft.apiKey || ''}
                              onChange={(event) => setModelDraft({ ...modelDraft, apiKey: event.target.value })}
                              placeholder={modelDraft.hasApiKey ? '已保存，留空不变' : '输入 API key'}
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item label="wire_api">
                            <Select
                              value={modelDraft.wireApi}
                              onChange={(value) => setModelDraft({ ...modelDraft, wireApi: value })}
                              options={[
                                { value: 'chat', label: 'chat/completions' },
                                { value: 'responses', label: 'responses' },
                                { value: 'anthropic', label: 'anthropic/messages' },
                              ]}
                            />
                          </Form.Item>
                        </Col>
                      </Row>

                      <Row gutter={12}>
                        <Col xs={24} md={12}>
                          <Form.Item label="auth">
                            <Select
                              value={modelDraft.authScheme}
                              onChange={(value) => setModelDraft({ ...modelDraft, authScheme: value })}
                              options={[
                                { value: 'bearer', label: 'bearer' },
                                { value: 'x-api-key', label: 'x-api-key' },
                                { value: 'none', label: 'none' },
                              ]}
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} md={12}>
                          <Form.Item label="reasoning">
                            <Select
                              value={modelDraft.reasoningEffort}
                              onChange={(value) => setModelDraft({ ...modelDraft, reasoningEffort: value })}
                              options={[
                                { value: 'low', label: 'low' },
                                { value: 'medium', label: 'medium' },
                                { value: 'high', label: 'high' },
                                { value: 'xhigh', label: 'xhigh' },
                              ]}
                            />
                          </Form.Item>
                        </Col>
                      </Row>

                      <Form.Item>
                        <Checkbox
                          checked={modelDraft.disableResponseStorage}
                          onChange={(event) => setModelDraft({ ...modelDraft, disableResponseStorage: event.target.checked })}
                        >
                          disable response storage
                        </Checkbox>
                      </Form.Item>

                      <Space>
                        <Button type="primary" loading={saving} onClick={saveModelDraft}>
                          保存并使用
                        </Button>
                        <Button onClick={() => activeModelProfile && setModelEditorDraft(activeModelProfile, modelConfig?.profiles || [])}>
                          还原当前
                        </Button>
                      </Space>
                    </Form>
                  </Col>
                </Row>
              </div>
            ),
          },
        ]}
      />
    </Card>
  )
}
