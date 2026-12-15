import { defineConfig } from 'vite';

// Serves the 0.11.0 shell, standing in for a self-hosted shell that hasn't
// been updated.
export default defineConfig({
    root: 'test/e2e/fixtures/legacy-0.11.0/shell',
    server: {
        host: '127.0.0.1',
        port: 5185,
        strictPort: true,
        headers: { 'Origin-Agent-Cluster': '?1' },
    },
    optimizeDeps: {
        include: ['promise-postmessage', '@vercel/analytics'],
    },
});
