import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { cronPlugin } from './vite-plugin-cron.ts'
import { persistPlugin } from './vite-plugin-persist.ts'
import { versionsPlugin } from './vite-plugin-versions.ts'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const giteaTarget = env.VITE_GITEA_PROXY_TARGET || 'http://192.168.91.99:3000'

  return {
    plugins: [react(), persistPlugin(), versionsPlugin(), cronPlugin()],
    server: {
      // 避开 Windows 保留端口段（本机常见 5145-5244，5173 会 EACCES）
      port: 5300,
      strictPort: false,
      proxy: {
        // 开发时绕过 CORS：浏览器请求 /api/gitea → 内网 Gitea
        '/api/gitea': {
          target: giteaTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/gitea/, ''),
        },
      },
    },
  }
})
