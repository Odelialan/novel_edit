'use client'

import { useEffect, useMemo, useState } from 'react'
import { Avatar, Button, Descriptions, Form, Input, Modal, Space, Tabs, Typography, App } from 'antd'
import {
  LockOutlined,
  SaveOutlined,
  SafetyCertificateOutlined,
  UserOutlined
} from '@ant-design/icons'
import { api } from '@/lib/api'
import { useAuthStore } from '@/store/authStore'

const { Text, Title } = Typography

interface UserProfileModalProps {
  open: boolean
  onClose: () => void
}

interface ProfileFormValues {
  nickname: string
  avatar_url: string
  bio: string
}

interface PasswordFormValues {
  old_password: string
  new_password: string
  confirm_password: string
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === 'object' && 'response' in error) {
    const response = (error as { response?: { data?: { error?: { msg?: string }; detail?: string } } }).response
    if (response?.data?.error?.msg) return response.data.error.msg
    if (typeof response?.data?.detail === 'string') return response.data.detail
  }
  return fallback
}

function formatDateTime(value?: string): string {
  if (!value) return '未知'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN')
}

export default function UserProfileModal({ open, onClose }: UserProfileModalProps) {
  const { message } = App.useApp()
  const { user, checkAuth } = useAuthStore()
  const [profileForm] = Form.useForm<ProfileFormValues>()
  const [passwordForm] = Form.useForm<PasswordFormValues>()
  const [savingProfile, setSavingProfile] = useState(false)
  const [changingPassword, setChangingPassword] = useState(false)

  const displayName = useMemo(() => {
    return user?.nickname?.trim() || user?.email || '用户'
  }, [user?.email, user?.nickname])

  useEffect(() => {
    if (!open) return
    profileForm.setFieldsValue({
      nickname: user?.nickname || '',
      avatar_url: user?.avatar_url || '',
      bio: user?.bio || '',
    })
    passwordForm.resetFields()
  }, [open, passwordForm, profileForm, user?.avatar_url, user?.bio, user?.nickname])

  const handleSaveProfile = async (values: ProfileFormValues) => {
    try {
      setSavingProfile(true)
      const response = await api.patch('/auth/profile', {
        nickname: values.nickname || '',
        avatar_url: values.avatar_url || '',
        bio: values.bio || '',
      })

      if (!response.data.ok) {
        message.error(response.data.error?.msg || '个人资料保存失败')
        return
      }

      await checkAuth()
      message.success(response.data.data?.message || '个人资料已保存')
    } catch (error) {
      message.error(getErrorMessage(error, '个人资料保存失败'))
    } finally {
      setSavingProfile(false)
    }
  }

  const handleChangePassword = async (values: PasswordFormValues) => {
    try {
      setChangingPassword(true)
      const response = await api.post('/auth/change-password', {
        old_password: values.old_password,
        new_password: values.new_password,
      })

      if (!response.data.ok) {
        message.error(response.data.error?.msg || '密码修改失败')
        return
      }

      passwordForm.resetFields()
      message.success(response.data.data?.message || '密码修改成功')
    } catch (error) {
      message.error(getErrorMessage(error, '密码修改失败'))
    } finally {
      setChangingPassword(false)
    }
  }

  const tabItems = [
    {
      key: 'profile',
      label: '基本资料',
      children: (
        <div className="space-y-5">
          <div className="flex items-center gap-4 rounded-md border border-gray-200 p-4">
            <Avatar size={64} src={user?.avatar_url || undefined} icon={<UserOutlined />} />
            <div className="min-w-0">
              <Title level={5} className="!mb-1 truncate">{displayName}</Title>
              <Text type="secondary" className="break-all">{user?.email || '未登录'}</Text>
            </div>
          </div>

          <Descriptions
            size="small"
            column={1}
            bordered
            items={[
              { key: 'email', label: '邮箱', children: user?.email || '未知' },
              { key: 'user_id', label: '用户 ID', children: user?.user_id || '未知' },
              { key: 'role', label: '权限', children: user?.is_admin ? '管理员' : '普通用户' },
              { key: 'created_at', label: '注册时间', children: formatDateTime(user?.created_at) },
            ]}
          />

          <Form
            form={profileForm}
            layout="vertical"
            requiredMark={false}
            onFinish={handleSaveProfile}
          >
            <Form.Item
              name="nickname"
              label="昵称"
              rules={[{ max: 80, message: '昵称最多 80 个字符' }]}
            >
              <Input prefix={<UserOutlined />} placeholder="用于右上角显示，可留空" />
            </Form.Item>

            <Form.Item
              name="avatar_url"
              label="头像地址"
              rules={[{ max: 500, message: '头像地址最多 500 个字符' }]}
            >
              <Input placeholder="https://example.com/avatar.png" />
            </Form.Item>

            <Form.Item
              name="bio"
              label="个人简介"
              rules={[{ max: 500, message: '个人简介最多 500 个字符' }]}
            >
              <Input.TextArea rows={4} showCount maxLength={500} placeholder="记录账号用途、写作身份或备注" />
            </Form.Item>

            <Form.Item className="!mb-0">
              <Button type="primary" htmlType="submit" icon={<SaveOutlined />} loading={savingProfile}>
                保存资料
              </Button>
            </Form.Item>
          </Form>
        </div>
      )
    },
    {
      key: 'security',
      label: '账户安全',
      children: (
        <div className="space-y-5">
          <div className="rounded-md border border-gray-200 p-4">
            <Space align="start">
              <SafetyCertificateOutlined className="mt-1 text-blue-600" />
              <div>
                <div className="font-medium">密码以哈希形式保存</div>
                <Text type="secondary">系统不能查看历史密码明文，只能通过旧密码校验后设置新密码。</Text>
              </div>
            </Space>
          </div>

          <Form
            form={passwordForm}
            layout="vertical"
            requiredMark={false}
            onFinish={handleChangePassword}
          >
            <Form.Item
              name="old_password"
              label="当前密码"
              rules={[{ required: true, message: '请输入当前密码' }]}
            >
              <Input.Password
                prefix={<LockOutlined />}
                placeholder="请输入当前密码"
                visibilityToggle
              />
            </Form.Item>

            <Form.Item
              name="new_password"
              label="新密码"
              rules={[
                { required: true, message: '请输入新密码' },
                { min: 6, message: '新密码至少 6 位' }
              ]}
            >
              <Input.Password
                prefix={<LockOutlined />}
                placeholder="请输入新密码"
                visibilityToggle
              />
            </Form.Item>

            <Form.Item
              name="confirm_password"
              label="确认新密码"
              dependencies={['new_password']}
              rules={[
                { required: true, message: '请再次输入新密码' },
                ({ getFieldValue }) => ({
                  validator(_, value) {
                    if (!value || getFieldValue('new_password') === value) {
                      return Promise.resolve()
                    }
                    return Promise.reject(new Error('两次输入的新密码不一致'))
                  },
                }),
              ]}
            >
              <Input.Password
                prefix={<LockOutlined />}
                placeholder="请再次输入新密码"
                visibilityToggle
              />
            </Form.Item>

            <Form.Item className="!mb-0">
              <Button type="primary" htmlType="submit" icon={<LockOutlined />} loading={changingPassword}>
                修改密码
              </Button>
            </Form.Item>
          </Form>
        </div>
      )
    }
  ]

  return (
    <Modal
      title="个人资料"
      open={open}
      onCancel={onClose}
      footer={[
        <Button key="close" onClick={onClose}>
          关闭
        </Button>
      ]}
      width={680}
      destroyOnClose
    >
      <Tabs items={tabItems} />
    </Modal>
  )
}
