import { describe, it, expect } from 'vitest';
import { createQueue } from '../src/zotero/queue';

const tick = () => new Promise((r) => setTimeout(r, 1));

describe('createQueue', () => {
	it('runs one job at a time, in order', async () => {
		const queue = createQueue();
		let inFlight = 0;
		let max = 0;
		const order: number[] = [];
		await Promise.all(
			[1, 2, 3, 4].map((n) =>
				queue.run(async () => {
					max = Math.max(max, ++inFlight);
					await tick();
					order.push(n);
					inFlight--;
				}),
			),
		);
		expect(max).toBe(1);
		expect(order).toEqual([1, 2, 3, 4]);
	});

	it('keeps going after a job fails', async () => {
		const queue = createQueue();
		const failed = queue.run(() => Promise.reject(new Error('boom')));
		const next = queue.run(() => Promise.resolve('ok'));
		await expect(failed).rejects.toThrow('boom');
		await expect(next).resolves.toBe('ok');
	});
});
