import { Notice, request } from 'obsidian';
import { CiteKey, CitationFormat, DatabaseWithPort } from '../types';
import { focusObsidian } from '../helpers';
import { DEFAULT_HEADERS, getBBTBase, isBBTRunning } from './connection';
import { getBibFromCiteKeys } from './jsonRPC';
import type { ZoteroItem } from './data';
import { pickerQueue } from './queue';

// ── Helpers ───────────────────────────────────────────────────────────────────

export function getCiteKeyFromAny(item: ZoteroItem): CiteKey | null {
	const key = item.citekey || item.citationKey;
	return key ? { key, library: item.libraryID ?? 1 } : null;
}

export function buildCAYWQuery(format: CitationFormat): string {
	switch (format.format) {
		case 'formatted-bibliography':
			return 'format=formatted-bibliography';
		case 'formatted-citation':
			return `format=formatted-citation${format.cslStyle ? `&style=${encodeURIComponent(format.cslStyle)}` : ''}`;
		case 'pandoc':
			return `format=pandoc${format.brackets ? '&brackets=true' : ''}`;
		case 'latex':
			return `format=latex&command=${encodeURIComponent(format.command || 'cite')}`;
		case 'biblatex':
			return `format=biblatex&command=${encodeURIComponent(format.command || 'autocite')}`;
		default:
			return 'format=pandoc';
	}
}

// ── Core CAYW calls ───────────────────────────────────────────────────────────

export async function getCAYWRaw(db: DatabaseWithPort, query: string): Promise<string | null> {
	if (!(await isBBTRunning(db))) return null;
	try {
		return await pickerQueue.run(() =>
			request({
				method: 'GET',
				url: `${getBBTBase(db)}/cayw?${query}`,
				headers: DEFAULT_HEADERS,
			}).finally(focusObsidian),
		);
	} catch (e) {
		console.error(e);
		new Notice(`Error processing citation: ${(e as Error).message}`, 10000);
		return null;
	}
}

export async function getCAYWJSON(db: DatabaseWithPort): Promise<ZoteroItem[] | null> {
	const res = await getCAYWRaw(
		db,
		'format=translate&translator=36a3b0b5-bad0-4a04-b79b-441c7cef77db&exportNotes=false',
	);
	if (!res) return null;
	try {
		return (JSON.parse(res) as { items?: ZoteroItem[] }).items ?? [];
	} catch (e) {
		console.error(e);
		return null;
	}
}

export async function getCiteKeys(db: DatabaseWithPort): Promise<CiteKey[]> {
	const json = await getCAYWJSON(db);
	if (!json) return [];
	return json.map(getCiteKeyFromAny).filter((k): k is CiteKey => k !== null);
}

// ── Citation format dispatcher ────────────────────────────────────────────────

export async function getCAYW(
	format: CitationFormat,
	db: DatabaseWithPort,
): Promise<string | null> {
	if (format.format === 'formatted-bibliography') {
		const citeKeys = await getCiteKeys(db);
		if (!citeKeys.length) return null;
		return getBibFromCiteKeys(citeKeys, db, format.cslStyle);
	}
	return getCAYWRaw(db, buildCAYWQuery(format));
}
