import { create } from 'zustand'
import Cookies from 'js-cookie'
import { api } from '@/lib/api'

interface User {
  user_id?: string
  email: string
  created_at: string
  is_admin?: boolean
  nickname?: string
  avatar_url?: string
  bio?: string
}

export interface SetupResult {
  success: boolean
  message?: string
}

interface AuthState {
  isAuthenticated: boolean
  user: User | null
  token: string | null
  login: (email: string, password: string) => Promise<boolean>
  logout: () => void
  checkAuth: () => Promise<void>
  register: (email: string, password: string) => Promise<SetupResult>
}

function getErrorMessage(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'response' in error) {
    const res = (error as { response?: { data?: { error?: { msg?: string }; detail?: string } } }).response
    if (res?.data?.error?.msg) return res.data.error.msg
    if (typeof res?.data?.detail === 'string') return res.data.detail
  }
  return undefined
}

export const useAuthStore = create<AuthState>((set, get) => ({
  isAuthenticated: false,
  user: null,
  token: null,

  login: async (email: string, password: string) => {
    try {
      const response = await api.post('/auth/login', { email, password })
      if (response.data.ok) {
        const { token, user } = response.data.data
        Cookies.set('auth_token', token, { expires: 7 })
        api.defaults.headers.common['Authorization'] = `Bearer ${token}`

        set({
          isAuthenticated: true,
          user,
          token
        })
        return true
      }
      return false
    } catch (error) {
      console.error('Login failed:', error)
      return false
    }
  },

  logout: () => {
    Cookies.remove('auth_token')
    delete api.defaults.headers.common['Authorization']

    set({
      isAuthenticated: false,
      user: null,
      token: null
    })
  },

  checkAuth: async () => {
    const token = Cookies.get('auth_token')
    if (!token) {
      // 没有token时确保认证状态为false
      set({
        isAuthenticated: false,
        user: null,
        token: null
      })
      return
    }

    try {
      api.defaults.headers.common['Authorization'] = `Bearer ${token}`
      const response = await api.get('/auth/me')

      if (response.data.ok) {
        set({
          isAuthenticated: true,
          user: response.data.data,
          token
        })
      } else {
        get().logout()
      }
    } catch (error) {
      console.log('Auth check failed, logging out')
      get().logout()
    }
  },

  register: async (email: string, password: string): Promise<SetupResult> => {
    try {
      const response = await api.post('/auth/register', { email, password })
      if (response.data.ok) return { success: true, message: response.data.data?.message }
      const msg = response.data.error?.msg
      return { success: false, message: msg || '注册失败' }
    } catch (error) {
      console.error('Register failed:', error)
      return { success: false, message: getErrorMessage(error) || '注册失败，请重试' }
    }
  }
}))
