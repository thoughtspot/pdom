import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        environment: 'jsdom',
        include: ['test/unit/**/*.test.{ts,tsx}'],
        restoreMocks: true,
        server: {
            deps: {
                // Its "main" is a UMD file that Node loads with no exports;
                // bundle it from its "module" entry, as browsers get it.
                inline: ['promise-postmessage'],
            },
        },
    },
});
