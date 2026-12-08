import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import ZoteroManager from '../src/main';
import { DataviewIntegration } from '../src/dataview';
import { ensureFormatIds } from '../src/formats';

/* eslint-disable @typescript-eslint/no-explicit-any */

function makePlugin(data: any, setSecret?: () => void) {
	const secrets = new Map<string, string>();
	const app = {
		secretStorage: {
			getSecret: (id: string) => secrets.get(id) ?? null,
			setSecret: setSecret ?? ((id: string, v: string) => void secrets.set(id, v)),
		},
	};
	const plugin: any = new (ZoteroManager as any)(app);
	plugin.data = data;
	return { plugin, secrets };
}

describe('ensureFormatIds', () => {
	it('takes the name for old formats and stays unique', () => {
		const formats: any[] = [{ name: 'A' }, { name: 'A' }, { name: '' }, { id: 'x', name: 'B' }];
		expect(ensureFormatIds(formats)).toBe(true);
		expect(formats[0].id).toBe('A');
		expect(formats[3].id).toBe('x');
		expect(new Set(formats.map((f) => f.id)).size).toBe(4);
		expect(ensureFormatIds(formats)).toBe(false);
	});
});

describe('reconcileCommands', () => {
	it('keeps command IDs across renames, and adds and removes commands', async () => {
		const { plugin } = makePlugin({
			citeFormats: [{ name: 'Pandoc', format: 'pandoc' }],
			exportFormats: [{ name: 'Lit' }],
		});
		await plugin.loadSettings();
		plugin.reconcileCommands();
		// Same IDs as 1.1.18, so existing hotkeys still apply
		expect([...plugin.commands]).toEqual([
			['zm-cite-Pandoc', 'Insert citation: Pandoc'],
			['zm-export-Lit', 'Export to Markdown: Lit'],
		]);

		plugin.settings.citeFormats[0].name = 'Renamed';
		plugin.settings.citeFormats.push({ id: 'new', name: 'Renamed', format: 'latex' });
		plugin.settings.exportFormats = [];
		plugin.reconcileCommands();
		expect([...plugin.commands]).toEqual([
			['zm-cite-Pandoc', 'Insert citation: Renamed'],
			['zm-cite-new', 'Insert citation: Renamed'],
		]);
	});
});

describe('API key migration', () => {
	beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
	afterEach(() => void vi.restoreAllMocks());

	it('moves the key out of data.json', async () => {
		const { plugin, secrets } = makePlugin({ webApiKey: 'k', webApiUserId: '1' });
		await plugin.loadSettings();
		expect([...secrets.values()]).toEqual(['k']);
		expect(JSON.stringify(plugin.saved)).not.toContain('webApiKey');
		expect(plugin.webConfig()).toEqual({ apiKey: 'k', libraryId: '1' });
	});

	it('keeps the key if secret storage fails', async () => {
		const { plugin } = makePlugin({ webApiKey: 'k' }, () => {
			throw new Error('locked');
		});
		await plugin.loadSettings();
		expect(plugin.settings.webApiKey).toBe('k');
	});
});

describe('Dataview startup pass', () => {
	afterEach(() => void vi.unstubAllGlobals());

	it('reads the vault in batches and survives a failed read', async () => {
		vi.stubGlobal('window', { setTimeout });
		let inFlight = 0;
		let max = 0;
		let reads = 0;
		const files = Array.from({ length: 25 }, (_, i) => ({ path: `${i}.md` }));
		const page = { fields: new Map() };
		const app = {
			vault: {
				getMarkdownFiles: () => files,
				cachedRead: async () => {
					max = Math.max(max, ++inFlight);
					await new Promise((r) => setTimeout(r, 1));
					inFlight--;
					if (++reads === 3) throw new Error('unreadable');
					return '@key';
				},
			},
			plugins: { plugins: { dataview: { api: { index: { pages: { get: () => page } } } } } },
		};
		await new DataviewIntegration({ app, register: () => undefined } as any).injectAll(10);
		expect(reads).toBe(25);
		expect(max).toBe(10);
	});
});
