import { defineConfig } from 'vite';

// Serves the e2e fixture pages, which use the library from source.
export default defineConfig({
    root: '.',
    server: {
        host: 'localhost',
        port: 5183,
        strictPort: true,
    },
    optimizeDeps: {
        entries: ['test/e2e/fixtures/*.html'],
        include: ['promise-postmessage', 'react', 'react-dom', 'react-dom/client'],
    },
});
