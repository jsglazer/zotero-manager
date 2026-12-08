import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
// The alias in vitest.config.ts resolves `obsidian` to this same module
import { obsidianMocks, Notice } from './obsidian-stub';
import { connect, isBBTRunning } from '../src/zotero/connection';
import { buildCAYWQuery, getCAYWRaw } from '../src/zotero/cayw';
import {
	getAllCiteKeys,
	getBibFromCiteKeys,
	getCSLByCiteKey,
	getItemJSONAcrossLibraries,
	getUserGroups,
	issuedToMoment,
} from '../src/zotero/jsonRPC';
import {
	fetchItemDetails,
	getSyncedCiteKey,
	getWebCitation,
	libraryPath,
	requireCiteKey,
	searchItems,
	toAnnotation,
} from '../src/zotero/webAPI';

interface Req {
	url: string;
	body?: string;
	headers: Record<string, string>;
}
interface Rpc {
	method: string;
	params: unknown[];
}

let requests: Req[];
// Each test gets its own port, because connection state is cached per base URL
let port = 40000;
let db: { database: 'Custom'; port: string };

function onRequest(handler: (r: Req) => unknown) {
	obsidianMocks.request = async (r: Req) => {
		requests.push(r);
		const res = await handler(r);
		return typeof res === 'string' ? res : JSON.stringify(res);
	};
}
function onRpc(handler: (call: Rpc) => unknown) {
	onRequest((r) => (r.body ? handler(JSON.parse(r.body) as Rpc) : 'ready'));
}
const rpcCalls = () => requests.flatMap((r) => (r.body ? [JSON.parse(r.body) as Rpc] : []));

beforeEach(() => {
	requests = [];
	Notice.messages = [];
	db = { database: 'Custom', port: String(port++) };
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
	vi.stubGlobal('window', { focus: () => undefined });
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const mixed = [
	{ key: 'a', library: 1 },
	{ key: 'g', library: 5 },
	{ key: 'b', library: 1 },
];

describe('JSON-RPC', () => {
	it('returns the result', async () => {
		onRpc(() => ({ result: [{ id: 1, name: 'My Library' }] }));
		expect(await getUserGroups(db)).toEqual([{ id: 1, name: 'My Library' }]);
	});

	it.each([{ error: { message: 'nope' } }, { error: {} }, 'not json'])(
		'returns null for %j',
		async (response) => {
			onRpc(() => response);
			expect(await getUserGroups(db)).toBeNull();
		},
	);

	it('exports each library of a mixed selection, keeping what succeeds', async () => {
		onRpc(({ params: [keys, , library] }) =>
			library === 5
				? { error: { message: 'gone' } }
				: {
						result: JSON.stringify({ items: (keys as string[]).map((citekey) => ({ citekey })) }),
					},
		);
		expect(await getItemJSONAcrossLibraries(mixed, db)).toEqual([
			{ citekey: 'a', libraryID: 1 },
			{ citekey: 'b', libraryID: 1 },
		]);
		expect(rpcCalls().map((c) => [c.params[0], c.params[2]])).toEqual([
			[['a', 'b'], 1],
			[['g'], 5],
		]);
		expect(Notice.messages[0]).toContain('gone');
	});

	it('builds bibliographies per library', async () => {
		onRpc(({ params }) => ({ result: `<p>${(params[0] as string[]).join()}</p>` }));
		expect(await getBibFromCiteKeys(mixed, db, undefined, 'html')).toBe('<p>a,b</p>\n<p>g</p>');
	});

	it('fetches issue dates for all items of a library in one call', async () => {
		const issued = { 'date-parts': [[2020, 5]] };
		onRpc(() => ({ result: JSON.stringify([{ 'citation-key': 'a', issued }, { id: 'b' }]) }));
		const csl = await getCSLByCiteKey([mixed[0], mixed[2]], db);
		expect(rpcCalls()).toHaveLength(1);
		expect(issuedToMoment(csl.get('1:a'))?.format('')).toBe('2020-05-01');
		expect(issuedToMoment(csl.get('1:b'))).toBeNull();
		expect(issuedToMoment(undefined)).toBeNull();
	});
});

describe('connection', () => {
	const web = { apiKey: 'k', libraryId: '1' };

	it('falls back to the Web API as soon as Zotero closes', async () => {
		onRequest(() => 'ready');
		expect(await connect(db, web)).toEqual({ mode: 'bbt', db });
		onRequest(() => Promise.reject(new Error('refused')));
		expect(await isBBTRunning(db, true)).toBe(true); // cached
		expect(await connect(db, web)).toEqual({ mode: 'webapi', web });
		expect(await connect(db, null)).toBeNull();
	});

	it('does not reuse a cached result for another port', async () => {
		onRequest(() => 'ready');
		expect(await isBBTRunning(db, true)).toBe(true);
		onRequest(() => Promise.reject(new Error('refused')));
		expect(await isBBTRunning({ ...db, port: '1' }, true)).toBe(false);
	});
});

describe('CAYW', () => {
	it('encodes query values', () => {
		const base = { id: 'x', name: 'x' };
		expect(buildCAYWQuery({ ...base, format: 'formatted-citation', cslStyle: 'a&b' })).toBe(
			'format=formatted-citation&style=a%26b',
		);
		expect(buildCAYWQuery({ ...base, format: 'latex', command: 'c&d' })).toContain('c%26d');
		expect(buildCAYWQuery({ ...base, format: 'latex', command: '' })).toContain('command=cite');
	});

	it('an open picker blocks a second picker but not JSON-RPC', async () => {
		let closePicker = () => undefined as void;
		onRequest((r) => {
			if (r.url.includes('probe')) return 'ready';
			if (r.body) return { result: [] };
			return new Promise((resolve) => (closePicker = () => resolve('@a')));
		});
		const pickers = () => requests.filter((r) => r.url.includes('format=pandoc')).length;
		const first = getCAYWRaw(db, 'format=pandoc');
		const second = getCAYWRaw(db, 'format=pandoc');
		await vi.waitFor(() => expect(pickers()).toBe(1));
		expect(await getUserGroups(db)).toEqual([]);
		expect(pickers()).toBe(1);
		closePicker();
		expect(await first).toBe('@a');
		await vi.waitFor(() => expect(pickers()).toBe(2));
		closePicker();
		expect(await second).toBe('@a');
	});
});

describe('getAllCiteKeys', () => {
	const library = [{ 'citation-key': 'a', title: 'A' }, { title: 'no key' }];

	it('shares one fetch, encodes library names, and keeps keys when Zotero fails', async () => {
		onRequest((r) => {
			if (r.url.includes('probe')) return 'ready';
			return r.body ? { result: [{ id: 2, name: 'R&D #1' }] } : library;
		});
		const results = await Promise.all([getAllCiteKeys(db), getAllCiteKeys(db), getAllCiteKeys(db)]);
		const expected = [{ libraryID: 2, citekey: 'a', title: 'A' }];
		expect(results).toEqual([expected, expected, expected]);
		const exports = requests.filter((r) => r.url.includes('/export/library'));
		expect(exports).toHaveLength(1);
		expect(exports[0].url).toContain('?/2/R%26D%20%231.');

		onRequest(() => Promise.reject(new Error('refused')));
		expect(await getAllCiteKeys(db, true)).toEqual(expected);
	});
});

describe('Web API', () => {
	const web = { apiKey: 'secret', libraryId: '42' };
	const item = (data: object) => ({ key: 'ITEM', data });

	it('builds library paths', () => {
		expect(libraryPath(' 42 ')).toBe('users/42');
		expect(libraryPath('groups/7')).toBe('groups/7');
		expect(libraryPath('4/../x?y')).toBe('users/4%2F..%2Fx%3Fy');
	});

	it('encodes searches, hides non-citable items, and keeps the key out of the URL', async () => {
		onRequest(() => [item({ itemType: 'book' }), item({ itemType: 'note' })]);
		expect(await searchItems('a&b', web)).toHaveLength(1);
		expect(requests[0].url).toContain('/users/42/items/top?');
		expect(requests[0].url).toContain('q=a%26b');
		expect(requests[0].url).not.toContain('secret');
		expect(requests[0].headers['Zotero-API-Key']).toBe('secret');
	});

	it('finds cite keys in the native field or Extra', () => {
		expect(getSyncedCiteKey(item({ citationKey: 'k1' }))).toBe('k1');
		expect(getSyncedCiteKey(item({ extra: 'DOI: x\nCitation Key: k2\n' }))).toBe('k2');
		expect(() => requireCiteKey(item({ title: 'T' }))).toThrow('no synced cite key');
	});

	it('formats citations', async () => {
		const it = item({ citationKey: 'k' });
		const base = { id: 'x', name: 'x' };
		expect(await getWebCitation(it, { ...base, format: 'pandoc', brackets: true }, web)).toBe(
			'[@k]',
		);
		expect(await getWebCitation(it, { ...base, format: 'latex' }, web)).toBe('\\cite{k}');
		onRequest(() => ({ ...it, citation: '<span>(S 2020)</span>' }));
		const format = { ...base, format: 'formatted-citation' as const, cslStyle: 'apa' };
		expect(await getWebCitation(it, format, web)).toBe('(S 2020)');
		expect(requests[0].url).toContain('style=apa');
	});

	it('parses annotation positions and survives bad ones', () => {
		const position = toAnnotation(item({ annotationPosition: '{"pageIndex":2}' }));
		expect(position.annotationPosition).toEqual({ pageIndex: 2 });
		expect(toAnnotation(item({ annotationPosition: '{' })).annotationPosition).toBeUndefined();
	});

	it('assembles an item with all pages of annotations, in document order', async () => {
		const annots = Array.from({ length: 101 }, (_, i) => ({
			key: `A${i}`,
			data: { itemType: 'annotation', annotationSortIndex: String(999 - i) },
		}));
		onRequest(({ url }) => {
			const { pathname, searchParams } = new URL(url);
			const start = Number(searchParams.get('start'));
			if (pathname.endsWith('/items/PDF/children')) return annots.slice(start, start + 100);
			if (pathname.endsWith('/children')) {
				return [
					{ key: 'NOTE', data: { itemType: 'note', note: '<p>n</p>' } },
					{
						key: 'PDF',
						data: { itemType: 'attachment', contentType: 'application/pdf', filename: 'a.pdf' },
					},
				];
			}
			if (pathname.endsWith('/collections/C2')) {
				return { data: { name: 'Child', parentCollection: 'C1' } };
			}
			if (pathname.endsWith('/collections/C1')) {
				return { data: { name: 'Top', parentCollection: false } };
			}
			return { ...item({ title: 'T', citationKey: 'k', collections: ['C2'] }), bib: '<p>B</p>' };
		});
		const { item: result, annotations } = await fetchItemDetails('ITEM', web);
		expect(result).toMatchObject({
			citekey: 'k',
			bibliography: 'B',
			select: 'zotero://select/library/items/ITEM',
			collections: [{ name: 'Child', fullPath: 'Top/Child' }],
			notes: [{ note: '<p>n</p>' }],
			attachments: [{ path: 'a.pdf' }],
		});
		const found = annotations.get(result.attachments![0])!;
		expect(found).toHaveLength(101);
		expect(found[0].key).toBe('A100');
	});
});
