import { describe, it, expect } from 'vitest';
import {
	hasPersist,
	keepsPersistedText,
	renderTemplate,
	withPersisted,
} from '../src/export/template.env';
import { appendExportDate, getLastExport } from '../src/export/template.helpers';

const TEMPLATE = '# {{title}}\n{% persist "notes" %}\nDefault\n{% endpersist %}\nEnd';
const render = (existing = '', template = TEMPLATE) =>
	renderTemplate('', template, withPersisted({ title: 'T' }, existing));

describe('persist blocks', () => {
	it('renders the default between markers on first export', async () => {
		expect(await render()).toBe('# T\n%%{persist "notes"}%%\nDefault\n%%{endpersist}%%\nEnd');
	});

	it.each(['Mine', '', '\n\n- a\n  - b\n\n', 'has {{ braces }} and $& and {% tags %}'])(
		'keeps edited text %j across repeated exports',
		async (text) => {
			const edited = (await render()).replace('Default', () => text);
			const second = await render(edited);
			expect(second).toBe(edited);
			expect(await render(second)).toBe(edited);
			expect(keepsPersistedText(edited, second)).toBe(true);
		},
	);

	it('supports computed keys in loops', async () => {
		const template = '{% for k in ["a", "b"] %}{% persist k %}x{% endpersist %}\n{% endfor %}';
		const edited = (await render('', template)).replace('x', 'first');
		expect(await render(edited, template)).toBe(edited);
	});

	it('supports keys named like Object properties', async () => {
		expect(await render('', '{% persist "constructor" %}d{% endpersist %}')).toContain('\nd\n');
	});

	it('rejects a missing key', async () => {
		await expect(render('', '{% persist %}x{% endpersist %}')).rejects.toThrow('persist needs');
	});

	it('hasPersist gives the same answer every time', async () => {
		const rendered = await render();
		expect([1, 2, 3].map(() => hasPersist(rendered))).toEqual([true, true, true]);
		expect(hasPersist('plain')).toBe(false);
	});
});

describe('keepsPersistedText', () => {
	const block = (key: string, text: string) => `%%{persist "${key}"}%%\n${text}\n%%{endpersist}%%`;

	it('is false for a note without persist blocks', () => {
		expect(keepsPersistedText('hand-written', block('a', 'x'))).toBe(false);
	});

	it('is false when the template dropped a block that has text', () => {
		expect(keepsPersistedText(block('a', 'x') + block('b', 'y'), block('a', 'x'))).toBe(false);
		expect(keepsPersistedText(block('a', 'x') + block('b', ' '), block('a', 'x'))).toBe(true);
	});

	it('is false when a marker was deleted', () => {
		const broken = `%%{persist "a"}%%\nx\n${block('b', 'y')}`;
		expect(keepsPersistedText(broken, broken)).toBe(false);
	});

	it('is false when two blocks share a key but not their text', async () => {
		const existing = `${block('a', 'x')}\n${block('a', 'y')}`;
		const template = '{% persist "a" %}{% endpersist %}{% persist "a" %}{% endpersist %}';
		expect(keepsPersistedText(existing, await render(existing, template))).toBe(false);
	});
});

describe('export date', () => {
	it('round-trips, hidden in an Obsidian comment', () => {
		const content = appendExportDate('body');
		expect(content).toMatch(/\n%%ZOTERO_EXPORT_DATE \S+%%$/);
		expect(Date.now() - getLastExport(content).valueOf()).toBeLessThan(5000);
	});

	it('reads the older marker, and returns the epoch without one', () => {
		const old = 'x\n%%%ZOTERO_EXPORT_DATE%%%2026-01-02T00:00:00.000Z';
		expect(getLastExport(old).valueOf()).toBe(Date.parse('2026-01-02'));
		expect(getLastExport('x').valueOf()).toBe(0);
	});
});
