import { App, TFile, normalizePath } from 'obsidian';
import path from 'path';
import { moment, type Moment } from '../moment';
import { ExportToMarkdownParams } from '../types';

// ── Export-date tracking ──────────────────────────────────────────────────────

// Written as an Obsidian comment so it stays hidden in reading view. The second
// form is what versions before 1.1.19 wrote.
const EXPORT_DATE_RE = /%%ZOTERO_EXPORT_DATE (\S+)%%|%%%ZOTERO_EXPORT_DATE%%%(.+)/;

export function appendExportDate(content: string): string {
	return `${content}\n%%ZOTERO_EXPORT_DATE ${moment().toISOString()}%%`;
}

export function getLastExport(content: string): Moment {
	const match = content.match(EXPORT_DATE_RE);
	return match ? moment((match[1] ?? match[2]).trim()) : moment(0);
}

// ── Path helpers ──────────────────────────────────────────────────────────────

export function replaceIllegalChars(str: string): string {
	return str
		.replace(/\s*[*?]+\s*/g, ' ')
		.trim()
		.replace(/\s*[:"<>|]+\s*/g, ' - ')
		.trim();
}

// Turns a rendered path template into a relative path that cannot leave its base
// folder: absolute prefixes and `.`/`..` segments are dropped. Backslashes count as
// separators because normalizePath() converts them later. Segments are filtered last,
// since removing illegal characters can itself produce `..` (from `..?`, say).
// Returns '' if nothing is left.
export function sanitizeFilePath(filePath: string): string {
	const parsed = path.parse(filePath.replace(/\\/g, '/'));
	return `${replaceIllegalChars(parsed.dir)}/${replaceIllegalChars(parsed.name)}${parsed.ext}`
		.split('/')
		.filter((segment) => !['', '.', '..'].includes(segment.trim()))
		.join('/');
}

export async function mkMDDir(app: App, mdPath: string): Promise<void> {
	const dir = normalizePath(path.dirname(mdPath));
	if (dir === '.' || dir === '') return;
	if (!(await app.vault.adapter.exists(dir))) {
		await app.vault.createFolder(dir);
	}
}

// ── Template loading ──────────────────────────────────────────────────────────

async function readTemplate(app: App, tplPath?: string): Promise<string | null> {
	if (!tplPath) return null;
	const file = app.vault.getAbstractFileByPath(normalizePath(tplPath));
	if (!(file instanceof TFile)) return null;
	return app.vault.read(file);
}

export async function getTemplates(
	app: App,
	params: ExportToMarkdownParams,
): Promise<{ template: string | null }> {
	const template = await readTemplate(app, params.exportFormat.templatePath);
	return { template };
}
