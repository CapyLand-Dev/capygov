import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [
		sveltekit({
			adapter: adapter(),
			paths: { origin: process.env.ORIGIN },
			csp: {
				mode: 'auto',
				directives: {
					'default-src': ['self'],
					'img-src': ['self', 'data:'],
					'style-src': ['self', 'unsafe-inline'],
					'frame-ancestors': ['none'],
					'form-action': ['self'],
					'base-uri': ['self']
				}
			}
		})
	],
	test: { include: ['src/**/*.test.ts'], fileParallelism: false }
});
