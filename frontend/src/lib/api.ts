import axios from 'axios'

function resolveApiBaseURL() {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, '')
  if (!configured) return '/api'
  return configured.endsWith('/api') ? configured : `${configured}/api`
}

export const api = axios.create({
  baseURL: resolveApiBaseURL(),
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json'
  }
})

// 请求拦截器
api.interceptors.request.use(
  (config) => {
    return config
  },
  (error) => {
    return Promise.reject(error)
  }
)

// 响应拦截器
api.interceptors.response.use(
  (response) => {
    return response
  },
  (error) => {
    if (error.response?.status === 401) {
      // 清除认证状态
      if (typeof window !== 'undefined') {
        document.cookie = 'auth_token=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;'
        window.location.reload()
      }
    }
    return Promise.reject(error)
  }
)
