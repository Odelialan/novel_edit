'use client'

import { useState, useEffect } from 'react'
import { Card, Button, Space, Input, Modal, Form, Typography, Tag, Popconfirm, Avatar, Select, Tabs, App, Pagination } from 'antd'
import { UserOutlined, PlusOutlined, EditOutlined, DeleteOutlined, TeamOutlined, ShareAltOutlined, RobotOutlined } from '@ant-design/icons'
import { useAuthStore } from '@/store/authStore'
import CharacterRelationshipGraph from './CharacterRelationshipGraph'

const { Title, Text } = Typography
const { Search } = Input
const { TextArea } = Input

interface Character {
  id: string
  name: string
  aliases: string[]
  gender?: string
  age?: number
  appearance?: string
  personality?: string
  relationships: Array<{
    target: string
    relation: string
  }>
  notes?: string
  novel_id: string
  created_at: string
  updated_at: string
  role_type?: string
  profile?: Record<string, any>
  tags?: string[]
  importance?: string
}

interface CharacterManagerProps {
  novelId: string
}

export default function CharacterManager({ novelId }: CharacterManagerProps) {
  const { message } = App.useApp()
  const [characters, setCharacters] = useState<Character[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [searchText, setSearchText] = useState('')
  const [isCreateModalVisible, setIsCreateModalVisible] = useState(false)
  const [isCreatingCharacter, setIsCreatingCharacter] = useState(false)
  const [isEditModalVisible, setIsEditModalVisible] = useState(false)
  const [editingCharacter, setEditingCharacter] = useState<Character | null>(null)
  const [createForm] = Form.useForm()
  const [editForm] = Form.useForm()
  const { token } = useAuthStore()
  const [aiLoading, setAiLoading] = useState(false)
  const [aiForm] = Form.useForm()
  const [aiResults, setAiResults] = useState<any[]>([])
  const [showPromptModal, setShowPromptModal] = useState(false)
  const [currentPrompt, setCurrentPrompt] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize] = useState(1) // 每页只显示一个角色

  // 角色重要性排序
  const roleTypeOrder = ['女主角', '男主角', '女二', '男二', '配角', '反派']

  const roleTypeOptions = [
    { value: '男主角', label: '男主角' },
    { value: '女主角', label: '女主角' },
    { value: '配角', label: '配角' },
    { value: '女二', label: '女二' },
    { value: '男二', label: '男二' },
    { value: '反派', label: '反派' }
  ]

  const getApiErrorMessage = (data: any, fallback: string) => {
    return data?.error?.msg || data?.detail || fallback
  }

  const splitCommaList = (value: unknown): string[] => {
    if (!value || typeof value !== 'string') return []
    return value.split(',').map(item => item.trim()).filter(Boolean)
  }

  const parseOptionalAge = (value: unknown): number | undefined => {
    if (value === undefined || value === null || value === '') return undefined
    const match = String(value).match(/\d+/)
    return match ? Number(match[0]) : undefined
  }

  const parseProfile = (value: unknown): Record<string, any> | undefined => {
    if (!value || typeof value !== 'string' || !value.trim()) return undefined
    try {
      return JSON.parse(value)
    } catch {
      throw new Error('详细设定必须是合法 JSON')
    }
  }

  const buildCharacterSeed = (values: any, roleType?: string) => {
    return {
      name: values.name || values.character_name || '',
      aliases: splitCommaList(values.aliases || values.character_aliases),
      gender: values.gender || values.character_gender || undefined,
      age: parseOptionalAge(values.age || values.character_age),
      appearance: values.appearance || values.character_appearance || undefined,
      personality: values.personality || values.character_personality || undefined,
      role_type: roleType || values.role_type || '配角',
      profile: typeof values.profile === 'string' ? parseProfile(values.profile) : values.profile,
      character_design: values.character_design || values.notes || ''
    }
  }

  const buildCharacterPayload = (values: any) => {
    return {
      name: values.name,
      aliases: Array.isArray(values.aliases) ? values.aliases : splitCommaList(values.aliases),
      gender: values.gender || undefined,
      age: parseOptionalAge(values.age),
      appearance: values.appearance || undefined,
      personality: values.personality || undefined,
      relationships: values.relationships || [],
      notes: values.notes || undefined,
      role_type: values.role_type || undefined,
      profile: typeof values.profile === 'string' ? parseProfile(values.profile) : values.profile
    }
  }

  const getNovelStoryInfo = async () => {
    const response = await fetch(`/api/novels/${encodeURIComponent(novelId)}`, {
      headers: { 'Authorization': `Bearer ${token}` }
    })
    if (!response.ok) return ''
    const result = await response.json()
    const novelInfo = result.data?.novel_info || result.data || result
    const meta = novelInfo.meta || {}
    return [
      `小说名称：${novelInfo.title || '未命名'}`,
      `小说类型：${meta.genre || novelInfo.genre || '未设定'}`,
      `篇幅体量：${meta.target_length || meta.length || '未设定'}`,
      `作品标签：${Array.isArray(meta.tags) ? meta.tags.join(', ') : (meta.tags || '未设定')}`,
      `故事背景：${meta.description || meta.world_setting || novelInfo.background || '未设定'}`
    ].join('\n')
  }

  const generateCharacterDesign = async (roleType: string, seed: any, storyInfo: string) => {
    const response = await fetch('/api/ai/character/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify({ novel_id: novelId, role_type: roleType, seed, story_info: storyInfo })
    })
    const result = response.ok ? await response.json() : null
    if (!response.ok || !result?.ok) {
      throw new Error(getApiErrorMessage(result, `AI生成角色设计失败（${roleType}）`))
    }
    const profile = result.data?.profile || {}
    if (profile.error) {
      throw new Error(String(profile.error))
    }
    return profile
  }

  const createCharacterRecord = async (payload: any) => {
    const response = await fetch(`/api/novels/${encodeURIComponent(novelId)}/characters`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    })
    const result = response.ok ? await response.json() : null
    if (!response.ok || !result?.ok) {
      throw new Error(getApiErrorMessage(result, '角色创建失败'))
    }
    return result.data?.character || payload
  }

  const loadCharacters = async () => {
    if (!token || !novelId) return

    setIsLoading(true)
    try {
      const response = await fetch(`/api/novels/${encodeURIComponent(novelId)}/characters`, {
        headers: { 'Authorization': `Bearer ${token}` }
      })

      if (response.ok) {
        const data = await response.json()
        console.log('加载角色响应数据:', data)
        console.log('data.data:', data.data)
        console.log('data.data.characters:', data.data?.characters)
        const characters = data.data?.characters || []
        console.log('最终角色数组:', characters)
        setCharacters(characters)
        console.log('设置角色列表完成，当前characters状态:', characters)
      } else {
        console.error('加载角色失败，状态码:', response.status)
        message.error('加载角色失败')
      }
    } catch (error) {
      console.error('加载角色失败:', error)
      message.error('加载角色失败，请稍后重试')
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    loadCharacters()
  }, [novelId, token])

  // 过滤角色
  const filteredCharacters = characters.filter(character => {
    if (!searchText) return true
    const searchLower = searchText.toLowerCase()
    return (
      character.name.toLowerCase().includes(searchLower) ||
      character.role_type?.toLowerCase().includes(searchLower) ||
      character.personality?.toLowerCase().includes(searchLower) ||
      character.appearance?.toLowerCase().includes(searchLower) ||
      character.aliases.some(alias => alias.toLowerCase().includes(searchLower))
    )
  })

  // 按角色重要性排序
  const sortedCharacters = filteredCharacters.sort((a, b) => {
    const aIndex = roleTypeOrder.indexOf(a.role_type || '')
    const bIndex = roleTypeOrder.indexOf(b.role_type || '')

    // 如果都在排序列表中，按列表顺序排序
    if (aIndex !== -1 && bIndex !== -1) {
      return aIndex - bIndex
    }

    // 如果只有一个在列表中，在列表中的排在前面
    if (aIndex !== -1) return -1
    if (bIndex !== -1) return 1

    // 如果都不在列表中，按创建时间排序
    return new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  })

  // 分页逻辑
  const totalPages = Math.ceil(sortedCharacters.length / pageSize)
  const startIndex = (currentPage - 1) * pageSize
  const endIndex = startIndex + pageSize
  const currentCharacters = sortedCharacters.slice(startIndex, endIndex)
  const currentCharacter = currentCharacters[0] // 当前页的角色

  // 调试信息
  console.log('当前characters状态:', characters)
  console.log('当前sortedCharacters状态:', sortedCharacters)
  console.log('当前页角色:', currentCharacter)
  console.log('搜索文本:', searchText)

  const handleCreateCharacter = async (values: any) => {
    if (!token || !novelId) return

    try {
      setIsCreatingCharacter(true)
      const roleType = values.role_type || '配角'
      const seed = buildCharacterSeed(values, roleType)
      const novelInfo = await getNovelStoryInfo()
      const storyInfo = [novelInfo, values.character_design, values.notes].filter(Boolean).join('\n\n')
      const aiResult = await generateCharacterDesign(roleType, seed, storyInfo)
      const payload = buildCharacterPayload({
        ...values,
        name: values.name || aiResult.name || `新角色-${roleType}`,
        gender: values.gender || aiResult.gender,
        age: values.age || aiResult.age,
        appearance: values.appearance || aiResult.appearance,
        personality: values.personality || aiResult.personality,
        role_type: aiResult.role_type || roleType,
        profile: {
          ...(aiResult.profile || {}),
          ...(typeof values.profile === 'string' && values.profile.trim() ? parseProfile(values.profile) : {})
        }
      })
      await createCharacterRecord(payload)
      message.success('角色设计已生成并创建')
      setIsCreateModalVisible(false)
      createForm.resetFields()
      await loadCharacters()
    } catch (error) {
      console.error('创建角色失败:', error)
      message.error(error instanceof Error ? error.message : '创建角色失败，请稍后重试')
    } finally {
      setIsCreatingCharacter(false)
    }
  }

  const handleEditCharacter = async (values: any) => {
    if (!token || !novelId || !editingCharacter) return

    try {
      const response = await fetch(`/api/novels/${encodeURIComponent(novelId)}/characters/${encodeURIComponent(editingCharacter.id)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(buildCharacterPayload(values))
      })

      const result = response.ok ? await response.json() : null
      if (response.ok && result?.ok) {
          message.success('角色更新成功')
          setIsEditModalVisible(false)
          setEditingCharacter(null)
          editForm.resetFields()
          loadCharacters()
      } else {
        message.error(getApiErrorMessage(result, '角色更新失败'))
      }
    } catch (error) {
      console.error('更新角色失败:', error)
      message.error(error instanceof Error ? error.message : '更新角色失败，请稍后重试')
    }
  }

  const handleDeleteCharacter = async (characterId: string) => {
    if (!token || !novelId) return

    try {
      const response = await fetch(`/api/novels/${encodeURIComponent(novelId)}/characters/${encodeURIComponent(characterId)}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      })

      if (response.ok) {
        message.success('角色删除成功')
        loadCharacters()
      } else {
        message.error('角色删除失败')
      }
    } catch (error) {
      console.error('删除角色失败:', error)
      message.error('删除角色失败，请稍后重试')
    }
  }

  const openEditModal = (character: Character) => {
    setEditingCharacter(character)
    editForm.setFieldsValue({
      ...character,
      aliases: character.aliases.join(', '),
      profile: character.profile ? JSON.stringify(character.profile, null, 2) : ''
    })
    setIsEditModalVisible(true)
  }

  const handleAiGenerate = async () => {
    if (!token || !novelId) return

    try {
      const v = await aiForm.validateFields()
      const roles: string[] = v.role_types || []
      if (!roles.length) {
        message.warning('请先选择角色类型')
        return
      }

      setAiLoading(true)
      setAiResults([])

      // 构建种子信息
      const seed = {
        name: v.character_name || '',
        aliases: splitCommaList(v.character_aliases),
        gender: v.character_gender || undefined,
        age: parseOptionalAge(v.character_age),
        appearance: v.character_appearance || undefined,
        personality: v.character_personality || undefined,
        character_design: v.character_design || ''
      }

      const novelInfo = await getNovelStoryInfo()
      const fullStoryInfo = [novelInfo, v.story_info, v.character_design].filter(Boolean).join('\n\n')

      // 显示提示词内容
      const promptContent = `小说信息：\n${novelInfo}\n\n故事信息：\n${v.story_info || '无'}\n\n角色设计要求：\n${v.character_design || '无'}\n\n角色种子信息：\n${JSON.stringify(seed, null, 2)}\n\n角色类型：${roles.join(', ')}`
      setCurrentPrompt(promptContent)

      let created = 0
      const failures: string[] = []
      for (const rt of roles) {
        try {
          const aiResult = await generateCharacterDesign(rt, { ...seed, role_type: rt }, fullStoryInfo)
          const payload = buildCharacterPayload({
            name: seed.name || aiResult.name || `新角色-${rt}`,
            aliases: seed.aliases,
            gender: seed.gender || aiResult.gender,
            age: seed.age || aiResult.age,
            appearance: aiResult.appearance || seed.appearance,
            personality: aiResult.personality || seed.personality,
            relationships: [],
            notes: undefined,
            role_type: aiResult.role_type || rt,
            profile: aiResult.profile || undefined
          })
          await createCharacterRecord(payload)
          created++
        } catch (error) {
          failures.push(`${rt}: ${error instanceof Error ? error.message : '生成失败'}`)
        }
      }

      if (created > 0) {
        message.success(`成功生成 ${created} 个角色`)
        await loadCharacters()
      }
      if (failures.length > 0) {
        message.warning(failures[0])
      } else if (created === 0) {
        message.warning('没有成功生成任何角色')
      }
    } catch (error) {
      console.error('AI生成角色失败:', error)
      message.error(error instanceof Error ? error.message : 'AI生成角色失败，请稍后重试')
    } finally {
      setAiLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100">
      <div className="max-w-7xl mx-auto p-6">
        {/* 页面头部 */}
        <div className="mb-8">
          <div className="flex items-center justify-between mb-6">
            <div>
              <Title level={2} className="!mb-2 text-gray-800 flex items-center">
                <div className="w-8 h-8 bg-gradient-to-r from-blue-500 to-purple-600 rounded-lg flex items-center justify-center mr-3">
                  <TeamOutlined className="text-white text-lg" />
                </div>
                角色管理
              </Title>
              <p className="text-gray-600 ml-11">管理小说中的角色设定和关系</p>
            </div>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => setIsCreateModalVisible(true)}
              size="large"
              className="shadow-lg hover:shadow-xl transition-all duration-300 bg-gradient-to-r from-blue-500 to-purple-600 border-0"
            >
              新增角色
            </Button>
          </div>

          {/* 搜索和筛选区域 */}
          <div className="bg-white rounded-2xl shadow-lg p-6 mb-6 border border-gray-100">
            <div className="flex flex-wrap items-center gap-4">
              <Search
                placeholder="搜索角色姓名或别名..."
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                style={{ width: 300 }}
                size="large"
                className="flex-1 min-w-64"
                prefix={<UserOutlined className="text-gray-400" />}
              />
            </div>
          </div>
        </div>

        {/* 使用Tabs展示角色列表和关系图 */}
        <Tabs
          defaultActiveKey="list"
          size="large"
          className="bg-white rounded-2xl shadow-lg p-6"
          items={[
            {
              key: 'list',
              label: (
                <span>
                  <TeamOutlined />
                  角色列表
                </span>
              ),
              children: (
                <div className="grid lg:grid-cols-3 gap-6">
                  <div className="lg:col-span-2">
                    {/* 角色统计头部 */}
                    <div className="bg-white rounded-xl shadow-lg p-6 mb-6 border border-gray-100">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center">
                          <div className="w-10 h-10 bg-gradient-to-r from-blue-500 to-purple-600 rounded-lg flex items-center justify-center mr-3">
                            <TeamOutlined className="text-white text-lg" />
                          </div>
                          <div>
                            <h3 className="text-xl font-semibold text-gray-800">角色列表</h3>
                            <p className="text-sm text-gray-600 mt-1">
                              共 {sortedCharacters.length} 个角色
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center space-x-2">
                          <Tag color="blue" className="px-3 py-1">
                            {sortedCharacters.filter(c => c.role_type === '男主角').length} 男主角
                          </Tag>
                          <Tag color="pink" className="px-3 py-1">
                            {sortedCharacters.filter(c => c.role_type === '女主角').length} 女主角
                          </Tag>
                        </div>
                      </div>
                    </div>

                    {/* 分页 - 上方 */}
                    {sortedCharacters.length > 0 && (
                      <div className="flex justify-center mb-6">
                        <Pagination
                          current={currentPage}
                          total={sortedCharacters.length}
                          pageSize={pageSize}
                          onChange={setCurrentPage}
                          showSizeChanger={false}
                          showQuickJumper={false}
                          showTotal={(total, range) => `第 ${range[0]}-${range[1]} 条，共 ${total} 条`}
                          className="bg-white px-6 py-3 rounded-lg shadow-sm"
                        />
                      </div>
                    )}

                    {/* 单角色详细展示 */}
                    {currentCharacter ? (
                      <div className="space-y-6">
                        {/* 角色基本信息卡片 */}
                        <Card className="shadow-lg border border-gray-200">
                          <div className="flex items-start space-x-6">
                            <Avatar
                              size={80}
                              icon={<UserOutlined />}
                              className="bg-gradient-to-br from-blue-500 to-purple-600 text-white"
                            />
                            <div className="flex-1">
                              <div className="flex items-center space-x-3 mb-3">
                                <Title level={2} className="!mb-0 text-gray-800">
                                  {currentCharacter.name}
                                </Title>
                                <Tag color={currentCharacter.role_type === '男主角' ? 'blue' : currentCharacter.role_type === '女主角' ? 'pink' : 'default'} className="px-3 py-1 text-base">
                                  {currentCharacter.role_type || '未知'}
                                </Tag>
                                <Tag color={currentCharacter.gender === 'male' || currentCharacter.gender === '男' ? 'blue' : 'pink'} className="px-3 py-1 text-base">
                                  {currentCharacter.gender === 'male' || currentCharacter.gender === '男' ? '男' : currentCharacter.gender === 'female' || currentCharacter.gender === '女' ? '女' : currentCharacter.gender || '未知'}
                                </Tag>
                                {currentCharacter.age && (
                                  <Tag color="green" className="px-3 py-1 text-base">{currentCharacter.age}岁</Tag>
                                )}
                              </div>

                              {/* 别名 */}
                              {currentCharacter.aliases && currentCharacter.aliases.length > 0 && (
                                <div className="mb-3">
                                  <Text type="secondary" className="text-base">
                                    别名：{currentCharacter.aliases.join('、')}
                                  </Text>
                                </div>
                              )}

                              {/* 操作按钮 */}
                              <div className="flex space-x-2">
                                <Button
                                  type="primary"
                                  icon={<EditOutlined />}
                                  onClick={() => openEditModal(currentCharacter)}
                                  className="bg-green-600 hover:bg-green-700"
                                >
                                  编辑角色
                                </Button>
                                <Popconfirm
                                  title="确定要删除这个角色吗？"
                                  description="删除后无法恢复。"
                                  onConfirm={() => handleDeleteCharacter(currentCharacter.id)}
                                  okText="确定"
                                  cancelText="取消"
                                >
                                  <Button
                                    danger
                                    icon={<DeleteOutlined />}
                                  >
                                    删除角色
                                  </Button>
                                </Popconfirm>
                              </div>
                            </div>
                          </div>
                        </Card>

                        {/* 角色详细设定 */}
                        {currentCharacter.profile && Object.keys(currentCharacter.profile).length > 0 && (
                          <Card title="详细设定" className="shadow-lg border border-gray-200">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              {Object.entries(currentCharacter.profile).map(([key, value]) => (
                                <div key={key} className="bg-gray-50 p-4 rounded-lg">
                                  <Text strong className="text-gray-700 text-base block mb-2">{key}：</Text>
                                  <Text className="text-gray-800 leading-relaxed">{value}</Text>
                                </div>
                              ))}
                            </div>
                          </Card>
                        )}

                        {/* 外貌描述 */}
                        {currentCharacter.appearance && (
                          <Card title="外貌描述" className="shadow-lg border border-gray-200">
                            <div className="bg-blue-50 p-4 rounded-lg">
                              <Text className="text-gray-800 leading-relaxed text-base">{currentCharacter.appearance}</Text>
                            </div>
                          </Card>
                        )}

                        {/* 性格描述 */}
                        {currentCharacter.personality && (
                          <Card title="性格描述" className="shadow-lg border border-gray-200">
                            <div className="bg-green-50 p-4 rounded-lg">
                              <Text className="text-gray-800 leading-relaxed text-base">{currentCharacter.personality}</Text>
                            </div>
                          </Card>
                        )}

                        {/* 关系网络 */}
                        {currentCharacter.relationships && currentCharacter.relationships.length > 0 && (
                          <Card title="关系网络" className="shadow-lg border border-gray-200">
                            <div className="bg-purple-50 p-4 rounded-lg">
                              <div className="space-y-2">
                                {currentCharacter.relationships.map((rel, index) => (
                                  <div key={index} className="flex items-center space-x-2">
                                    <Text className="text-gray-800 text-base">
                                      <Text strong>{rel.target}</Text> - {rel.relation}
                                    </Text>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </Card>
                        )}

                        {/* 备注 */}
                        {currentCharacter.notes && (
                          <Card title="备注" className="shadow-lg border border-gray-200">
                            <div className="bg-yellow-50 p-4 rounded-lg">
                              <Text className="text-gray-800 leading-relaxed text-base">{currentCharacter.notes}</Text>
                            </div>
                          </Card>
                        )}

                        {/* 完整JSON数据 */}
                        <Card title="完整JSON数据" className="shadow-lg border border-gray-200">
                          <div className="bg-gray-900 p-4 rounded-lg overflow-auto">
                            <pre className="text-green-400 text-sm">
                              {JSON.stringify(currentCharacter, null, 2)}
                            </pre>
                          </div>
                        </Card>
                      </div>
                    ) : (
                      <Card className="shadow-lg border border-gray-200">
                        <div className="text-center py-12">
                          <UserOutlined className="text-6xl text-gray-300 mb-4" />
                          <Title level={3} className="text-gray-500">暂无角色数据</Title>
                          <Text className="text-gray-400">请先创建角色或调整搜索条件</Text>
                        </div>
                      </Card>
                    )}

                    {/* 分页 - 下方 */}
                    {sortedCharacters.length > 0 && (
                      <div className="flex justify-center mt-6">
                        <Pagination
                          current={currentPage}
                          total={sortedCharacters.length}
                          pageSize={pageSize}
                          onChange={setCurrentPage}
                          showSizeChanger={false}
                          showQuickJumper={false}
                          showTotal={(total, range) => `第 ${range[0]}-${range[1]} 条，共 ${total} 条`}
                          className="bg-white px-6 py-3 rounded-lg shadow-sm"
                        />
                      </div>
                    )}
                  </div>
                  <div className="lg:col-span-1 space-y-4">
                    {/* AI生成角色卡片 */}
                    <Card
                      title={
                        <div className="flex items-center">
                          <div className="w-8 h-8 bg-gradient-to-r from-green-500 to-blue-500 rounded-lg flex items-center justify-center mr-3">
                            <RobotOutlined className="text-white" />
                          </div>
                          <span className="text-lg font-semibold">AI 生成角色</span>
                        </div>
                      }
                      className="shadow-lg border border-gray-100"
                      extra={
                        <Space>
                          <Button
                            type="primary"
                            loading={aiLoading}
                            className="bg-gradient-to-r from-green-500 to-blue-500 border-0 shadow-md hover:shadow-lg transition-all"
                            onClick={handleAiGenerate}
                          >
                            生成角色
                          </Button>
                        </Space>
                      }
                    >
                <Form form={aiForm} layout="vertical" initialValues={{}}>
                  <Form.Item name="role_types" label="角色类型（可多选）" rules={[{ required: true, message: '请选择至少一个角色类型' }]}>
                    <Select mode="multiple" options={roleTypeOptions} placeholder="选择要生成的角色类别" />
                  </Form.Item>
                  <Form.Item label="提示词（只读，来自 ai_character_prompts.json）">
                    <div className="text-xs text-gray-500">将自动按上方角色类型读取，无需在此维护。</div>
                  </Form.Item>
                        <Form.Item name="story_info" label="故事信息（可选）">
                          <TextArea rows={3} placeholder="有助于AI匹配设定，例如：古代言情/仙侠/校园等" />
                  </Form.Item>
                        <Form.Item name="character_design" label="角色设计（可选）">
                    <TextArea rows={3} placeholder="有助于AI匹配设定，例如：古代言情/仙侠/校园等" />
                  </Form.Item>
                </Form>
                      </Card>
            </div>
          </div>
            )
          },
          {
            key: 'graph',
            label: (
              <span>
                <ShareAltOutlined />
                关系图
              </span>
            ),
            children: (
              <CharacterRelationshipGraph
                characters={characters}
                loading={isLoading}
              />
            )
          }
        ]}
      />

      {/* 创建角色模态框 */}
      <Modal
        title="生成并创建新角色"
        open={isCreateModalVisible}
        onCancel={() => setIsCreateModalVisible(false)}
        footer={null}
        width={600}
      >
        <Form
          form={createForm}
          layout="vertical"
          onFinish={handleCreateCharacter}
        >
          <Form.Item
            name="name"
            label="角色姓名"
            rules={[{ required: true, message: '请输入角色姓名' }]}
          >
            <Input placeholder="请输入角色姓名" />
          </Form.Item>

          <Form.Item
            name="aliases"
            label="别名（可选）"
            extra="多个别名用逗号分隔"
          >
            <Input placeholder="例如：主角, 英雄, 张三" />
          </Form.Item>

          <div className="grid grid-cols-2 gap-4">
            <Form.Item name="gender" label="性别">
              <Input placeholder="男/女" />
            </Form.Item>
            <Form.Item name="age" label="年龄">
              <Input placeholder="年龄" type="number" />
            </Form.Item>
          </div>

          <Form.Item name="appearance" label="外貌描述">
            <TextArea rows={2} placeholder="描述角色的外貌特征..." />
          </Form.Item>

          <Form.Item name="personality" label="性格特点">
            <TextArea rows={2} placeholder="描述角色的性格特点..." />
          </Form.Item>

          <Form.Item name="role_type" label="角色类型">
              <Select placeholder="选择角色类型">
                {roleTypeOptions.map(option => (
                  <Select.Option key={option.value} value={option.value}>
                    {option.label}
                  </Select.Option>
                ))}
              </Select>
          </Form.Item>

            <Form.Item name="character_design" label="角色设计要求（可选）">
              <TextArea rows={3} placeholder="例如：反派但不脸谱化；前期是盟友，后期因利益分歧转向；需要和女主形成价值观冲突。" />
          </Form.Item>

            <Form.Item name="profile" label="详细设定（JSON格式）">
              <TextArea rows={4} placeholder='{"身份职业": "修仙门派弟子", "家庭关系": "孤儿"}' />
          </Form.Item>

            <Form.Item name="notes" label="备注">
              <TextArea rows={2} placeholder="其他备注信息..." />
          </Form.Item>

          <Form.List name="relationships">
            {(fields, { add, remove }) => (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <Text>关系（可选）</Text>
                  <Button size="small" onClick={() => add({ target: '', relation: '' })}>新增关系</Button>
                </div>
                {fields.map((field) => (
                  <div key={field.key} className="grid grid-cols-5 gap-2 mb-2">
                    <Form.Item {...field} name={[field.name, 'target']} className="col-span-2" rules={[{ required: true, message: '目标角色ID' }]}>
                      <Input placeholder="目标角色ID" />
                    </Form.Item>
                    <Form.Item {...field} name={[field.name, 'relation']} className="col-span-2" rules={[{ required: true, message: '关系类型' }]}>
                      <Input placeholder="关系类型，如：朋友/师徒/同事" />
                    </Form.Item>
                    <Button danger onClick={() => remove(field.name)}>删除</Button>
                  </div>
                ))}
              </div>
            )}
          </Form.List>

            <Form.Item>
              <Space>
              <Button type="primary" htmlType="submit" loading={isCreatingCharacter}>
                生成并创建角色
              </Button>
                <Button onClick={() => setIsCreateModalVisible(false)}>
                  取消
              </Button>
            </Space>
          </Form.Item>
        </Form>
      </Modal>

      {/* 编辑角色模态框 */}
      <Modal
        title="编辑角色"
        open={isEditModalVisible}
          onCancel={() => setIsEditModalVisible(false)}
        footer={null}
        width={600}
      >
        <Form
          form={editForm}
          layout="vertical"
          onFinish={handleEditCharacter}
        >
          <Form.Item
            name="name"
            label="角色姓名"
            rules={[{ required: true, message: '请输入角色姓名' }]}
          >
            <Input placeholder="请输入角色姓名" />
          </Form.Item>

          <Form.Item
            name="aliases"
            label="别名（可选）"
            extra="多个别名用逗号分隔"
          >
            <Input placeholder="例如：主角, 英雄, 张三" />
          </Form.Item>

          <div className="grid grid-cols-2 gap-4">
            <Form.Item name="gender" label="性别">
              <Input placeholder="男/女" />
            </Form.Item>
            <Form.Item name="age" label="年龄">
              <Input placeholder="年龄" type="number" />
            </Form.Item>
          </div>

          <Form.Item name="appearance" label="外貌描述">
            <TextArea rows={2} placeholder="描述角色的外貌特征..." />
          </Form.Item>

          <Form.Item name="personality" label="性格特点">
            <TextArea rows={2} placeholder="描述角色的性格特点..." />
          </Form.Item>

          <Form.Item name="role_type" label="角色类型">
              <Select placeholder="选择角色类型">
                {roleTypeOptions.map(option => (
                  <Select.Option key={option.value} value={option.value}>
                    {option.label}
                  </Select.Option>
                ))}
              </Select>
          </Form.Item>

            <Form.Item name="profile" label="详细设定（JSON格式）">
              <TextArea rows={4} placeholder='{"身份职业": "修仙门派弟子", "家庭关系": "孤儿"}' />
          </Form.Item>

            <Form.Item name="notes" label="备注">
              <TextArea rows={2} placeholder="其他备注信息..." />
          </Form.Item>

          <Form.List name="relationships">
            {(fields, { add, remove }) => (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <Text>关系（可选）</Text>
                  <Button size="small" onClick={() => add({ target: '', relation: '' })}>新增关系</Button>
                </div>
                {fields.map((field) => (
                  <div key={field.key} className="grid grid-cols-5 gap-2 mb-2">
                    <Form.Item {...field} name={[field.name, 'target']} className="col-span-2" rules={[{ required: true, message: '目标角色ID' }]}>
                      <Input placeholder="目标角色ID" />
                    </Form.Item>
                    <Form.Item {...field} name={[field.name, 'relation']} className="col-span-2" rules={[{ required: true, message: '关系类型' }]}>
                      <Input placeholder="关系类型，如：朋友/师徒/同事" />
                    </Form.Item>
                    <Button danger onClick={() => remove(field.name)}>删除</Button>
                  </div>
                ))}
              </div>
            )}
          </Form.List>

            <Form.Item>
              <Space>
              <Button type="primary" htmlType="submit">
                更新角色
              </Button>
                <Button onClick={() => setIsEditModalVisible(false)}>
                  取消
              </Button>
            </Space>
          </Form.Item>
        </Form>
      </Modal>

        {/* 提示词查看模态框 */}
      <Modal
          title="AI提示词"
        open={showPromptModal}
        onCancel={() => setShowPromptModal(false)}
        footer={[
          <Button key="close" onClick={() => setShowPromptModal(false)}>
            关闭
          </Button>
        ]}
        width={800}
      >
        <div style={{ maxHeight: '500px', overflow: 'auto' }}>
          <pre style={{
            whiteSpace: 'pre-wrap',
              fontFamily: 'monospace',
            fontSize: '12px',
              lineHeight: '1.5',
              padding: '16px',
            backgroundColor: '#f5f5f5',
            border: '1px solid #d9d9d9'
          }}>
            {currentPrompt}
          </pre>
        </div>
      </Modal>
      </div>
    </div>
  )
}
