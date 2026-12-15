import { defineConfig } from 'vite';

// Serves hosting/ the way pdom.dev does, including the Origin-Agent-Cluster
// header from vercel.json.
export default defineConfig({
    root: 'hosting',
    server: {
        host: '127.0.0.1',
        port: 5184,
        strictPort: true,
        headers: { 'Origin-Agent-Cluster': '?1' },
    },
    optimizeDeps: {
        include: ['promise-postmessage', '@vercel/analytics'],
    },
});
