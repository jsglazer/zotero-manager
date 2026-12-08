// Zotero Web API fallback — used when Better BibTeX is not reachable.
// Docs: https://www.zotero.org/support/dev/web_api/v3/basics
//
// Requests throw on failure; commands report the error.

import { htmlToMarkdown, request } from 'obsidian';
import { CitationFormat, WebAPIConfig } from '../types';
import { getLocalURI } from './annotations';
import type { ZoteroAnnotation, ZoteroAttachment, ZoteroCollection, ZoteroItem } from './data';

const API_BASE = 'https://api.zotero.org';
const PAGE_SIZE = 100;

export interface WebAPIItem {
	key: string;
	data: Record<string, unknown> & {
		itemType?: string;
		title?: string;
		date?: string;
		extra?: string;
		citationKey?: string;
		collections?: string[];
		creators?: Array<{ lastName?: string; name?: string }>;
	};
	csljson?: ZoteroItem;
	bib?: string;
	citation?: string;
}

// `users/<id>`, or `groups/<id>` when the configured ID says so.
export function libraryPath(libraryId: string): string {
	const id = libraryId.trim();
	const group = id.match(/^groups?\/(\d+)$/i);
	return group ? `groups/${group[1]}` : `users/${encodeURIComponent(id)}`;
}

async function get(web: WebAPIConfig, path: string, params: Record<string, string> = {}) {
	return request({
		method: 'GET',
		url: `${API_BASE}/${libraryPath(web.libraryId)}/${path}?${new URLSearchParams({ format: 'json', ...params })}`,
		headers: {
			'Zotero-API-Key': web.apiKey,
			'Zotero-API-Version': '3',
			Accept: 'application/json',
		},
	});
}

export async function validateWebApi(web: WebAPIConfig): Promise<boolean> {
	try {
		await get(web, 'items', { limit: '1' });
		return true;
	} catch {
		return false;
	}
}

// ── Fetching ──────────────────────────────────────────────────────────────────

export async function searchItems(query: string, web: WebAPIConfig): Promise<WebAPIItem[]> {
	const res = await get(web, 'items/top', { limit: '25', ...(query ? { q: query } : {}) });
	return (JSON.parse(res) as WebAPIItem[]).filter(
		(i) => !['attachment', 'note', 'annotation'].includes(i.data.itemType ?? ''),
	);
}

async function fetchItem(key: string, web: WebAPIConfig, cslStyle?: string): Promise<WebAPIItem> {
	const res = await get(web, `items/${encodeURIComponent(key)}`, {
		include: 'data,csljson,bib,citation',
		...(cslStyle ? { style: cslStyle } : {}),
	});
	return JSON.parse(res) as WebAPIItem;
}

async function fetchChildren(key: string, web: WebAPIConfig): Promise<WebAPIItem[]> {
	const all: WebAPIItem[] = [];
	for (;;) {
		const res = await get(web, `items/${encodeURIComponent(key)}/children`, {
			limit: String(PAGE_SIZE),
			start: String(all.length),
		});
		const page = JSON.parse(res) as WebAPIItem[];
		all.push(...page);
		if (page.length < PAGE_SIZE) return all;
	}
}

async function fetchCollection(key: string, web: WebAPIConfig): Promise<ZoteroCollection> {
	const names: string[] = [];
	const seen = new Set<string>();
	let next: string | false | undefined = key;
	while (next && !seen.has(next)) {
		seen.add(next);
		const res = await get(web, `collections/${encodeURIComponent(next)}`);
		const { data } = JSON.parse(res) as {
			data: { name: string; parentCollection?: string | false };
		};
		names.unshift(data.name);
		next = data.parentCollection;
	}
	return { key, name: names[names.length - 1], fullPath: names.join('/') };
}

// ── Conversion to the shapes Better BibTeX returns ────────────────────────────

// Zotero syncs a cite key as its own field (Zotero 8) or, when pinned by Better
// BibTeX, as a line in Extra. Unpinned keys on older versions never leave the
// local machine.
export function getSyncedCiteKey(item: WebAPIItem): string | undefined {
	return item.data.citationKey || item.data.extra?.match(/^\s*citation key\s*:\s*(\S+)/im)?.[1];
}

export function requireCiteKey(item: WebAPIItem): string {
	const key = getSyncedCiteKey(item);
	if (!key) {
		throw new Error(
			`"${item.data.title ?? item.key}" has no synced cite key. Start Zotero, or pin the key in Better BibTeX and sync.`,
		);
	}
	return key;
}

function itemURI(key: string, web: WebAPIConfig): string {
	return `http://zotero.org/${libraryPath(web.libraryId)}/items/${key}`;
}

export function toAnnotation(item: WebAPIItem): ZoteroAnnotation {
	const annotation = { ...item.data, key: item.key } as ZoteroAnnotation;
	// The Web API sends the position as a JSON string
	const position: unknown = item.data.annotationPosition;
	if (typeof position === 'string') {
		try {
			annotation.annotationPosition = JSON.parse(
				position,
			) as ZoteroAnnotation['annotationPosition'];
		} catch {
			delete annotation.annotationPosition;
		}
	}
	return annotation;
}

function toAttachment(item: WebAPIItem, web: WebAPIConfig): ZoteroAttachment {
	const { filename, path, contentType } = item.data as Record<string, string | undefined>;
	const uri = itemURI(item.key, web);
	return {
		...item.data,
		uri,
		select: getLocalURI('select', uri),
		// No local path is available; the file name is enough to recognise PDFs
		path: filename || path || (contentType === 'application/pdf' ? `${item.key}.pdf` : undefined),
	};
}

export interface WebItemDetails {
	source: WebAPIItem;
	item: ZoteroItem;
	annotations: Map<ZoteroAttachment, ZoteroAnnotation[]>;
}

// Fetches an item with its notes, attachments and annotations. Related items and
// annotation images are not available through the Web API.
export async function fetchItemDetails(
	key: string,
	web: WebAPIConfig,
	cslStyle?: string,
): Promise<WebItemDetails> {
	const source = await fetchItem(key, web, cslStyle);
	const children = await fetchChildren(key, web);
	const uri = itemURI(key, web);

	const annotations: WebItemDetails['annotations'] = new Map();
	const attachments: ZoteroAttachment[] = [];
	for (const child of children.filter((c) => c.data.itemType === 'attachment')) {
		const attachment = toAttachment(child, web);
		attachments.push(attachment);
		// Only stored files that Zotero's reader opens can have annotations
		if (!/pdf|epub|html/.test(String(child.data.contentType ?? ''))) continue;
		const found = (await fetchChildren(child.key, web))
			.filter((c) => c.data.itemType === 'annotation')
			.map(toAnnotation)
			.sort((a, b) =>
				String(a.annotationSortIndex ?? '').localeCompare(String(b.annotationSortIndex ?? '')),
			);
		if (found.length) annotations.set(attachment, found);
	}

	const collections: ZoteroCollection[] = [];
	for (const c of source.data.collections ?? []) collections.push(await fetchCollection(c, web));

	const citekey = getSyncedCiteKey(source);
	const item: ZoteroItem = {
		...source.data,
		itemKey: key,
		citekey,
		citationKey: citekey,
		uri,
		select: getLocalURI('select', uri),
		notes: children
			.filter((c) => c.data.itemType === 'note')
			.map((c) => ({ ...c.data, uri: itemURI(c.key, web) })),
		attachments,
		collections,
		relations: [],
		bibliography: htmlToMarkdown(source.bib ?? ''),
	};
	return { source, item, annotations };
}

// ── Citations and links ───────────────────────────────────────────────────────

export async function getWebCitation(
	item: WebAPIItem,
	format: CitationFormat,
	web: WebAPIConfig,
): Promise<string> {
	switch (format.format) {
		case 'formatted-citation':
		case 'formatted-bibliography': {
			const full = await fetchItem(item.key, web, format.cslStyle);
			const html = format.format === 'formatted-citation' ? full.citation : full.bib;
			return htmlToMarkdown(html ?? '').trim();
		}
		case 'latex':
			return `\\${format.command || 'cite'}{${requireCiteKey(item)}}`;
		case 'biblatex':
			return `\\${format.command || 'autocite'}{${requireCiteKey(item)}}`;
		default: {
			const key = `@${requireCiteKey(item)}`;
			return format.brackets ? `[${key}]` : key;
		}
	}
}

// Opens the item's first PDF, or selects the item if it has none.
export async function getWebItemLink(item: WebAPIItem, web: WebAPIConfig): Promise<string> {
	const pdf = (await fetchChildren(item.key, web)).find(
		(c) => c.data.contentType === 'application/pdf',
	);
	return pdf
		? getLocalURI('open-pdf', itemURI(pdf.key, web))
		: getLocalURI('select', itemURI(item.key, web));
}
