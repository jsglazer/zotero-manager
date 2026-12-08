import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { Notice, TFile, obsidianMocks } from './obsidian-stub';
import { exportToMarkdown } from '../src/export/export';
import { DEFAULT_SETTINGS } from '../src/types';
import { confirmOverwrite } from '../src/ui/ConfirmModal';

vi.mock('../src/ui/ConfirmModal', () => ({ confirmOverwrite: vi.fn() }));

/* eslint-disable @typescript-eslint/no-explicit-any */

const confirm = vi.mocked(confirmOverwrite);
let dir: string;
let files: Map<string, string>;
let items: any[];
let calls: string[];
let port = 41000;

function makeApp(): any {
	const file = (p: string) => Object.assign(new TFile(), { path: p });
	return {
		vault: {
			adapter: { getBasePath: () => path.join(dir, 'vault'), exists: async () => true },
			getAbstractFileByPath: (p: string) => (files.has(p) ? file(p) : null),
			read: async (f: any) => files.get(f.path),
			modify: async (f: any, c: string) => void files.set(f.path, c),
			create: async (p: string, c: string) => void files.set(p, c),
		},
	};
}

function run(overrides: object = {}) {
	return exportToMarkdown(makeApp(), {
		settings: DEFAULT_SETTINGS,
		connection: { mode: 'bbt', db: { database: 'Custom', port: String(port) } },
		exportFormat: {
			id: 'f',
			name: 'f',
			templatePath: 'tpl.md',
			outputPathTemplate: '{{citekey}}.md',
			imageOutputPathTemplate: 'images/{{title}}',
			imageBaseNameTemplate: '{{citekey}}',
			...overrides,
		},
	});
}

beforeEach(() => {
	port++;
	dir = mkdtempSync(path.join(os.tmpdir(), 'zm-'));
	mkdirSync(path.join(dir, 'vault'));
	writeFileSync(path.join(dir, 'A1.png'), 'png');
	files = new Map([['tpl.md', '{{authorString}} {{year}}\n{% persist "n" %}{% endpersist %}']]);
	calls = [];
	Notice.messages = [];
	confirm.mockReset();
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
	vi.stubGlobal('window', { focus: () => undefined });

	const pdf = (n: number) => ({
		path: `/z/${n}.pdf`,
		uri: `http://zotero.org/users/1/items/P${n}`,
	});
	items = [
		{
			citationKey: 'a',
			libraryID: 1,
			title: '../../../evil',
			uri: 'http://zotero.org/users/1/items/A',
			attachments: [pdf(1), pdf(2)],
		},
	];
	obsidianMocks.request = async ({ url, body }: any) => {
		if (url.includes('probe')) return 'ready';
		if (!body) return JSON.stringify({ items });
		const { method, params } = JSON.parse(body);
		calls.push(method);
		const annotation = {
			key: 'A1',
			annotationType: 'image',
			annotationImagePath: path.join(dir, 'A1.png'),
			annotationPosition: { pageIndex: 0, rects: [[1, 2]] },
		};
		const results: Record<string, unknown> = {
			'item.collections': {},
			'item.bibliography': '<p>bib</p>',
			'item.attachments': [{ ...pdf(1), annotations: [annotation] }, pdf(2)],
			'item.export': JSON.stringify(
				String(params[1]).startsWith('36a3')
					? { items }
					: [
							{
								'citation-key': 'a',
								author: [{ family: 'Smith', given: 'J' }],
								issued: { 'date-parts': [[2020]] },
							},
						],
			),
		};
		return JSON.stringify({ result: results[method] });
	};
});
afterEach(() => {
	rmSync(dir, { recursive: true });
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('exportToMarkdown', () => {
	it('keeps images in the vault when a title contains ../', async () => {
		expect(await run()).toEqual(['a.md']);
		expect(readdirSync(dir).sort()).toEqual(['A1.png', 'vault']);
		expect(existsSync(path.join(dir, 'vault/images/evil/a-1-x1-y2.png'))).toBe(true);
	});

	it('fills author and year, and fetches attachments once per item', async () => {
		await run();
		expect(files.get('a.md')).toMatch(/^Smith, J 2020\n/);
		expect(calls.filter((c) => c === 'item.attachments')).toHaveLength(1);
	});

	it('re-exports a note with persist blocks without asking', async () => {
		await run();
		files.set('a.md', files.get('a.md')!.replace('%%\n\n%%', '%%\nmine\n%%'));
		await run();
		expect(files.get('a.md')).toContain('%%{persist "n"}%%\nmine\n%%{endpersist}%%');
		expect(confirm).not.toHaveBeenCalled();
	});

	it('asks before overwriting an unprotected note', async () => {
		files.set('a.md', 'hand-written');
		confirm.mockResolvedValueOnce(false);
		expect(await run()).toEqual([]);
		expect(files.get('a.md')).toBe('hand-written');
		confirm.mockResolvedValueOnce(true);
		expect(await run()).toEqual(['a.md']);
		expect(files.get('a.md')).toContain('Smith');
	});

	it('does not overwrite edits made while the dialog was open', async () => {
		files.set('a.md', 'old');
		confirm.mockImplementationOnce(async () => {
			files.set('a.md', 'newer');
			return true;
		});
		expect(await run()).toEqual([]);
		expect(files.get('a.md')).toBe('newer');
	});

	it('skips a bad item with a notice and exports the rest', async () => {
		// No cite key, so the output path is blank for this one
		items.unshift({ title: 'Keyless', notes: [{}], attachments: [{ path: '/z/9.pdf' }] });
		expect(await run({ outputPathTemplate: '{{citekey}}' })).toEqual(['a']);
		expect(Notice.messages.join()).toContain('skipped "Keyless"');
	});

	it('reports a broken path template', async () => {
		expect(await run({ outputPathTemplate: '{{citekey' })).toEqual([]);
		expect(Notice.messages.join()).toContain('skipped "a"');
	});
});
