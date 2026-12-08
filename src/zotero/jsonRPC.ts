import { Notice, htmlToMarkdown, request } from 'obsidian';
import { moment, type Moment } from '../moment';
import { CiteKey, CiteKeyExport, DatabaseWithPort } from '../types';
import type { ZoteroAttachment, ZoteroCollection, ZoteroItem } from './data';
import { padNumber } from '../helpers';
import { DEFAULT_HEADERS, getBBTBase, isBBTRunning } from './connection';
import { requestQueue } from './queue';

async function rpc<T = unknown>(
	db: DatabaseWithPort,
	method: string,
	params: unknown[] = [],
): Promise<T> {
	const res = await requestQueue.run(() =>
		request({
			method: 'POST',
			url: `${getBBTBase(db)}/json-rpc`,
			body: JSON.stringify({ jsonrpc: '2.0', method, params }),
			headers: DEFAULT_HEADERS,
		}),
	);
	const parsed = JSON.parse(res) as { error?: { message?: string }; result: T };
	if (parsed.error) throw new Error(parsed.error.message ?? 'Unknown Better BibTeX error');
	return parsed.result;
}

// Better BibTeX resolves cite keys within one library per call, so a selection
// that mixes My Library and group items needs one call per library.
export function groupByLibrary(citeKeys: CiteKey[]): Map<number, CiteKey[]> {
	const groups = new Map<number, CiteKey[]>();
	for (const k of citeKeys) {
		const group = groups.get(k.library);
		if (group) group.push(k);
		else groups.set(k.library, [k]);
	}
	return groups;
}

// ── Notes ─────────────────────────────────────────────────────────────────────

export async function getNotesFromCiteKeys(
	citeKeys: CiteKey[],
	db: DatabaseWithPort,
): Promise<Record<string, string[]> | null> {
	try {
		return await rpc<Record<string, string[]>>(db, 'item.notes', [citeKeys.map((k) => k.key)]);
	} catch (e) {
		console.error(e);
		new Notice(`Error retrieving notes: ${(e as Error).message}`, 10000);
		return null;
	}
}

// ── Collections ───────────────────────────────────────────────────────────────

export async function getCollectionFromCiteKey(
	citeKey: CiteKey,
	db: DatabaseWithPort,
): Promise<ZoteroCollection[] | null> {
	try {
		const result = await rpc<Record<string, ZoteroCollection[]>>(db, 'item.collections', [
			[citeKey.key],
			true,
		]);
		const cols = result[citeKey.key];
		if (!cols) return [];
		return cols.map((c) => {
			let pointer: ZoteroCollection = c;
			const fullPath = [c.name];
			while (pointer.parentCollection) {
				fullPath.push(pointer.parentCollection.name);
				pointer = pointer.parentCollection;
			}
			return { key: c.key, name: c.name, fullPath: fullPath.reverse().join('/') };
		});
	} catch (e) {
		console.error(e);
		return null;
	}
}

// ── Attachments ───────────────────────────────────────────────────────────────

export async function getAttachmentsFromCiteKey(
	citeKey: CiteKey,
	db: DatabaseWithPort,
): Promise<ZoteroAttachment[] | null> {
	try {
		return await rpc<ZoteroAttachment[]>(db, 'item.attachments', [citeKey.key, citeKey.library]);
	} catch (e) {
		console.error(e);
		return null;
	}
}

// ── Bibliography ──────────────────────────────────────────────────────────────

export async function getBibFromCiteKeys(
	citeKeys: CiteKey[],
	db: DatabaseWithPort,
	cslStyle?: string,
	format?: string,
	silent = false,
): Promise<string | null> {
	if (!citeKeys.length) return null;
	try {
		const params: Record<string, unknown> = { quickCopy: true, contentType: 'html' };
		if (cslStyle) {
			delete params.quickCopy;
			params.id = cslStyle;
		}
		const parts: string[] = [];
		for (const [library, keys] of groupByLibrary(citeKeys)) {
			parts.push(
				await rpc<string>(db, 'item.bibliography', [keys.map((k) => k.key), params, library]),
			);
		}
		const result = parts.join('\n');
		if (format === 'html') return result;
		return htmlToMarkdown(result);
	} catch (e) {
		console.error(e);
		if (!silent) new Notice(`Error retrieving bibliography: ${(e as Error).message}`, 10000);
		return null;
	}
}

export function getBibFromCiteKey(
	citeKey: CiteKey,
	db: DatabaseWithPort,
	cslStyle?: string,
	format?: string,
	silent = false,
) {
	return getBibFromCiteKeys([citeKey], db, cslStyle, format, silent);
}

// ── Item JSON ─────────────────────────────────────────────────────────────────

// BetterBibTeX JSON: Zotero-native items (itemType, creators, date, notes,
// attachments) — what the note templates read. Not CSL-JSON: pandoc --citeproc
// cannot read it; use getCSLJSONFromCiteKeys for that.
const BBT_JSON_TRANSLATOR = '36a3b0b5-bad0-4a04-b79b-441c7cef77db';
const CSL_JSON_TRANSLATOR = 'f4b52ab0-f878-4556-85a0-c7aeedd09dfc';
const BIBLATEX_TRANSLATOR = 'f895aa0d-f28e-47fe-b247-2ea77c6ed583';

export async function getItemJSONFromCiteKeys(
	citeKeys: CiteKey[],
	db: DatabaseWithPort,
	libraryID: number,
): Promise<ZoteroItem[] | null> {
	try {
		const result = await rpc<string | unknown[]>(db, 'item.export', [
			citeKeys.map((k) => k.key),
			BBT_JSON_TRANSLATOR,
			libraryID,
		]);
		const parsed = (
			Array.isArray(result) ? JSON.parse(result[2] as string) : JSON.parse(result)
		) as { items: ZoteroItem[] };
		return parsed.items;
	} catch (e) {
		console.error(e);
		new Notice(`Error retrieving item data: ${(e as Error).message}`, 10000);
		return null;
	}
}

// Item JSON for cite keys from any mix of libraries. A library that fails has
// already shown a Notice; the others are still returned.
export async function getItemJSONAcrossLibraries(
	citeKeys: CiteKey[],
	db: DatabaseWithPort,
): Promise<ZoteroItem[]> {
	const items: ZoteroItem[] = [];
	for (const [library, keys] of groupByLibrary(citeKeys)) {
		for (const item of (await getItemJSONFromCiteKeys(keys, db, library)) ?? []) {
			item.libraryID ??= library;
			items.push(item);
		}
	}
	return items;
}

// Raw text of an item.export with `translator`, or null on failure. Silent:
// these back the public API, whose callers report errors their own way.
async function exportCiteKeys(
	citeKeys: CiteKey[],
	db: DatabaseWithPort,
	libraryID: number,
	translator: string,
): Promise<string | null> {
	try {
		const result = await rpc<string | unknown[]>(db, 'item.export', [
			citeKeys.map((k) => k.key),
			translator,
			libraryID,
		]);
		return Array.isArray(result) ? (result[2] as string) : result;
	} catch (e) {
		console.error(e);
		return null;
	}
}

export async function getCSLJSONFromCiteKeys(
	citeKeys: CiteKey[],
	db: DatabaseWithPort,
	libraryID: number,
): Promise<unknown[] | null> {
	const text = await exportCiteKeys(citeKeys, db, libraryID, CSL_JSON_TRANSLATOR);
	if (text === null) return null;
	try {
		const items: unknown = JSON.parse(text);
		return Array.isArray(items) ? items : null;
	} catch (e) {
		console.error(e);
		return null;
	}
}

export function getBibLaTeXFromCiteKeys(
	citeKeys: CiteKey[],
	db: DatabaseWithPort,
	libraryID: number,
): Promise<string | null> {
	return exportCiteKeys(citeKeys, db, libraryID, BIBLATEX_TRANSLATOR);
}

// CSL records for the given cite keys, looked up with cslKey(). One request per
// library, however many items there are.
export async function getCSLByCiteKey(
	citeKeys: CiteKey[],
	db: DatabaseWithPort,
): Promise<Map<string, ZoteroItem>> {
	const records = new Map<string, ZoteroItem>();
	for (const [library, keys] of groupByLibrary(citeKeys)) {
		const items = (await getCSLJSONFromCiteKeys(keys, db, library)) as ZoteroItem[] | null;
		for (const item of items ?? []) {
			const key = item['citation-key'] ?? item.id;
			if (typeof key === 'string') records.set(cslKey({ key, library }), item);
		}
	}
	return records;
}

export function cslKey(citeKey: CiteKey): string {
	return `${citeKey.library}:${citeKey.key}`;
}

// First day covered by a CSL `issued` date, or null if it has no parsed parts.
export function issuedToMoment(item: ZoteroItem | undefined): Moment | null {
	const [y, m, d] = item?.issued?.['date-parts']?.[0] ?? [];
	if (!y) return null;
	return moment(`${y}-${m ? padNumber(m) : '01'}-${d ? padNumber(d) : '01'}`, 'YYYY-MM-DD');
}

// ── Cite-key export (all keys in a library) ───────────────────────────────────

export async function getUserGroups(
	db: DatabaseWithPort,
): Promise<Array<{ id: number | string; name: string }> | null> {
	try {
		return await rpc<Array<{ id: number | string; name: string }>>(db, 'user.groups', []);
	} catch (e) {
		console.error(e);
		return null;
	}
}

async function exportLibraryCiteKeys(
	db: DatabaseWithPort,
	libraryID: number | string,
	name: string,
): Promise<CiteKeyExport[]> {
	const res = await requestQueue.run(() =>
		request({
			method: 'GET',
			url: `${getBBTBase(db)}/export/library?/${encodeURIComponent(libraryID)}/${encodeURIComponent(name)}.${CSL_JSON_TRANSLATOR}`,
			headers: DEFAULT_HEADERS,
		}),
	);
	const entries: unknown = JSON.parse(res);
	if (!Array.isArray(entries)) return [];
	return (entries as Array<{ 'citation-key'?: string; title?: string }>).flatMap((e) =>
		e['citation-key'] && e.title
			? [{ libraryID: Number(libraryID), citekey: e['citation-key'], title: e.title }]
			: [],
	);
}

let cachedKeys: CiteKeyExport[] = [];
let lastFetch = 0;
let cachedBase = '';
let pending: { base: string; promise: Promise<CiteKeyExport[]> } | null = null;

// Every cite key in every library, cached for 60 seconds. Concurrent callers share
// one fetch. If Zotero can't be reached, returns the last known keys.
export function getAllCiteKeys(db: DatabaseWithPort, force = false): Promise<CiteKeyExport[]> {
	const base = getBBTBase(db);
	if (base !== cachedBase) {
		cachedBase = base;
		cachedKeys = [];
	}
	if (!force && cachedKeys.length && Date.now() - lastFetch < 60_000) {
		return Promise.resolve(cachedKeys);
	}
	if (pending?.base === base) return pending.promise;

	const promise = fetchAllCiteKeys(db).then((keys) => {
		if (base !== cachedBase) return keys ?? [];
		if (keys) {
			cachedKeys = keys;
			lastFetch = Date.now();
		}
		return cachedKeys;
	});
	const entry = { base, promise };
	pending = entry;
	void promise.finally(() => {
		if (pending === entry) pending = null;
	});
	return promise;
}

// null if Zotero is unreachable or no library could be read.
async function fetchAllCiteKeys(db: DatabaseWithPort): Promise<CiteKeyExport[] | null> {
	if (!(await isBBTRunning(db, true))) return null;
	const groups = await getUserGroups(db);
	if (!groups) return null;

	const all: CiteKeyExport[] = [];
	let succeeded = false;
	for (const g of groups) {
		try {
			all.push(...(await exportLibraryCiteKeys(db, g.id, g.name)));
			succeeded = true;
		} catch (e) {
			console.error(`zotero-manager: could not read cite keys from "${g.name}"`, e);
		}
	}
	return succeeded ? all : null;
}

// ── Relations ─────────────────────────────────────────────────────────────────

export async function getItemJSONFromRelations(
	libraryID: number,
	relations: string[],
	db: DatabaseWithPort,
): Promise<ZoteroItem[]> {
	const uriMap: Record<string, string> = {};
	const idOrder: string[] = [];
	const idMap: Record<string, ZoteroItem> = {};
	const citekeys: CiteKey[] = [];

	try {
		const result = await rpc<Record<string, string>>(db, 'item.citationkey', [
			relations.map((r) => {
				const id = r.split('/').pop()!;
				idOrder.push(id);
				uriMap[id] = r;
				return `${libraryID}:${id}`;
			}),
		]);

		for (const k of Object.keys(result)) {
			const id = k.split(':').pop()!;
			if (result[k]) {
				citekeys.push({ key: result[k], library: libraryID });
				idMap[id] = { citekey: result[k], uri: uriMap[id] };
			} else {
				idMap[id] = { uri: uriMap[id] };
			}
		}
	} catch (e) {
		console.error(e);
		return [];
	}

	const items: ZoteroItem[] = citekeys.length
		? ((await getItemJSONFromCiteKeys(citekeys, db, libraryID)) ?? [])
		: [];

	return idOrder.map((id) => {
		if (idMap[id]?.citekey) {
			const item = items.find((i) => (i.citekey || i.citationKey) === idMap[id].citekey);
			if (item) return item;
		}
		return idMap[id];
	});
}
