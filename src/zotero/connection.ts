import { Notice, request } from 'obsidian';
import { Connection, Database, DatabaseWithPort, WebAPIConfig } from '../types';

export const DEFAULT_HEADERS = {
	'Content-Type': 'application/json',
	'User-Agent': 'obsidian/zotero-manager',
	Accept: 'application/json',
	Connection: 'keep-alive',
};

export function getPort(database: Database, port?: string): string {
	if (database === 'Zotero') return '23119';
	if (database === 'Juris-M') return '24119';
	return port ?? '23119';
}

export function getBBTBase(db: DatabaseWithPort): string {
	return `http://127.0.0.1:${getPort(db.database, db.port)}/better-bibtex`;
}

// ── BBT connectivity probe ────────────────────────────────────────────────────

// Base URL that last answered, and when. Only successes are cached.
let lastReady = { base: '', at: 0 };

async function probe(db: DatabaseWithPort): Promise<boolean> {
	const base = getBBTBase(db);
	let ready = false;
	try {
		const res = await request({
			method: 'GET',
			url: `${base}/cayw?probe=true`,
			headers: DEFAULT_HEADERS,
		});
		ready = res === 'ready';
	} catch {
		/* not running */
	}
	lastReady = ready ? { base, at: Date.now() } : { base: '', at: 0 };
	return ready;
}

export async function isBBTRunning(db: DatabaseWithPort, silent = false): Promise<boolean> {
	if (lastReady.base === getBBTBase(db) && Date.now() - lastReady.at < 30_000) return true;
	if (await probe(db)) return true;
	if (!silent) {
		new Notice(
			'Cannot connect to Zotero. Please ensure it is running and the Better BibTeX plugin is installed.',
			10000,
		);
	}
	return false;
}

// ── Connection selection ──────────────────────────────────────────────────────

// Always probes afresh: a cached "running" would keep commands on Better BibTeX
// for up to 30 seconds after Zotero closes.
export async function connect(
	db: DatabaseWithPort,
	web: WebAPIConfig | null,
): Promise<Connection | null> {
	if (await probe(db)) return { mode: 'bbt', db };
	return web ? { mode: 'webapi', web } : null;
}

export function warnNoConnection() {
	new Notice(
		'Zotero Manager: Cannot connect to Zotero.\n' +
			'Either start Zotero with Better BibTeX, or configure the Zotero Web API in settings.',
		10000,
	);
}
