import { App, Notice, TFile, htmlToMarkdown, normalizePath } from 'obsidian';
import { moment, type Moment } from '../moment';
import {
	CiteKey,
	Connection,
	DatabaseWithPort,
	ExportFormat,
	ExportToMarkdownParams,
	RenderCiteTemplateParams,
} from '../types';
import { getVaultRoot, resolveInVault } from '../helpers';
import { concatAnnotations, convertNativeAnnotation, getLocalURI } from '../zotero/annotations';
import { getCiteKeyFromAny, getCiteKeys } from '../zotero/cayw';
import type {
	FormattedAnnotation,
	ZoteroAnnotation,
	ZoteroAttachment,
	ZoteroItem,
	ZoteroNote,
} from '../zotero/data';
import {
	cslKey,
	getAttachmentsFromCiteKey,
	getBibFromCiteKey,
	getCSLByCiteKey,
	getCollectionFromCiteKey,
	getItemJSONAcrossLibraries,
	getItemJSONFromRelations,
	issuedToMoment,
} from '../zotero/jsonRPC';
import { fetchItemDetails, requireCiteKey } from '../zotero/webAPI';
import { confirmOverwrite } from '../ui/ConfirmModal';
import { pickWebItem } from '../ui/WebSearchModal';
import { applyBasicTemplates } from './basicTemplates';
import { hasPersist, keepsPersistedText, renderTemplate, withPersisted } from './template.env';
import {
	appendExportDate,
	getLastExport,
	getTemplates,
	mkMDDir,
	sanitizeFilePath,
} from './template.helpers';
import { processZoteroAnnotationNotes } from './exportNotes';

// An enriched item plus the raw annotations of each of its attachments.
interface PreparedItem {
	item: ZoteroItem;
	annotations: Map<ZoteroAttachment, ZoteroAnnotation[]>;
}

function reportItemError(item: ZoteroItem, e: unknown) {
	console.error(e);
	const label = getCiteKeyFromAny(item)?.key ?? item.title ?? 'item';
	new Notice(`Zotero Manager: skipped "${label}": ${(e as Error).message}`, 10000);
}

// ── Item data enrichment ──────────────────────────────────────────────────────

async function processNote(app: App, note: ZoteroNote) {
	if (note.note) {
		note.note = htmlToMarkdown(await processZoteroAnnotationNotes(app, note.note, {}));
	}
	if (note.dateAdded) note.dateAdded = moment(note.dateAdded);
	if (note.dateModified) note.dateModified = moment(note.dateModified);
	if (note.uri) note.desktopURI = getLocalURI('select', note.uri);
}

function processAttachment(attachment: ZoteroAttachment) {
	if (attachment.dateAdded) attachment.dateAdded = moment(attachment.dateAdded);
	if (attachment.dateModified) attachment.dateModified = moment(attachment.dateModified);
	if (attachment.uri) {
		attachment.itemKey = attachment.uri.split('/').pop();
		attachment.desktopURI = attachment.select ?? getLocalURI('select', attachment.uri);
		if (attachment.path?.endsWith('.pdf')) {
			attachment.pdfURI = getLocalURI('open-pdf', attachment.uri);
		}
	}
}

// Enrichment that needs no further requests, shared by both connection modes.
// Zotero's own item data has free-text dates and `creators`; the CSL record
// supplies the parsed date and the author/editor lists that templates read.
async function enrichItem(
	app: App,
	item: ZoteroItem,
	importDate: Moment,
	csl: ZoteroItem | undefined,
) {
	item.importDate = importDate;
	item.exportDate = importDate;
	item.desktopURI = item.select ?? (item.uri ? getLocalURI('select', item.uri) : undefined);

	if (item.accessDate) item.accessDate = moment(item.accessDate);
	if (item.dateAdded) item.dateAdded = moment(item.dateAdded);
	if (item.dateModified) item.dateModified = moment(item.dateModified);

	item.date = issuedToMoment(csl);
	item.issued ??= csl?.issued;
	item.author ??= csl?.author;
	item.editor ??= csl?.editor;

	for (const note of item.notes ?? []) await processNote(app, note);
	for (const attachment of item.attachments ?? []) processAttachment(attachment);
}

// ── Better BibTeX items ───────────────────────────────────────────────────────

interface BBTContext {
	app: App;
	db: DatabaseWithPort;
	importDate: Moment;
	cslStyle?: string;
}

function fetchCSL(items: ZoteroItem[], db: DatabaseWithPort) {
	const citeKeys = items.map(getCiteKeyFromAny).filter((k): k is CiteKey => k !== null);
	return getCSLByCiteKey(citeKeys, db);
}

async function processBBTItem(
	ctx: BBTContext,
	item: ZoteroItem,
	csl: Map<string, ZoteroItem>,
	skipRelations = false,
) {
	const citekey = getCiteKeyFromAny(item);
	await enrichItem(ctx.app, item, ctx.importDate, citekey ? csl.get(cslKey(citekey)) : undefined);

	if (citekey) {
		item.citekey ||= citekey.key;
		item.citationKey ||= citekey.key;
		item.collections = (await getCollectionFromCiteKey(citekey, ctx.db)) ?? [];
		item.bibliography = (await getBibFromCiteKey(citekey, ctx.db, ctx.cslStyle)) ?? '';
	}

	if (!skipRelations) await processRelations(ctx, item);
}

// Replaces the item's relation URIs with the related items themselves.
async function processRelations(ctx: BBTContext, item: ZoteroItem) {
	const uris = Array.isArray(item.relations)
		? (item.relations as string[])
		: Object.values(item.relations ?? {}).flatMap((v) => (Array.isArray(v) ? (v as string[]) : []));
	if (!uris.length) {
		item.relations = [];
		return;
	}

	const related = (await getItemJSONFromRelations(item.libraryID ?? 1, uris, ctx.db)).filter(
		Boolean,
	);
	const withKeys = related.filter((r) => getCiteKeyFromAny(r));
	for (const r of withKeys) r.libraryID ??= item.libraryID;
	const csl = await fetchCSL(withKeys, ctx.db);
	for (const r of withKeys) await processBBTItem(ctx, r, csl, true);
	item.relations = related;
}

// The translator export lacks annotations; item.attachments has them. The two
// lists are matched by file path.
async function getAnnotations(
	item: ZoteroItem,
	db: DatabaseWithPort,
): Promise<PreparedItem['annotations']> {
	const result: PreparedItem['annotations'] = new Map();
	const citekey = getCiteKeyFromAny(item);
	if (!citekey || !item.attachments?.length) return result;

	const full = (await getAttachmentsFromCiteKey(citekey, db)) ?? [];
	const byPath = new Map(full.filter((a) => a?.path).map((a) => [a.path, a.annotations]));
	for (const attachment of item.attachments) {
		const annotations = byPath.get(attachment.path);
		if (annotations?.length) result.set(attachment, annotations);
	}
	return result;
}

// ── Picking items ─────────────────────────────────────────────────────────────

interface PickOptions {
	cslStyle?: string;
	annotations: boolean;
	requireCiteKey: boolean;
}

// Lets the user choose items and returns them ready for templates. Items that
// fail are reported and left out.
async function pickItems(
	app: App,
	connection: Connection,
	options: PickOptions,
): Promise<PreparedItem[]> {
	const importDate = moment();

	if (connection.mode === 'webapi') {
		const picked = await pickWebItem(app, connection.web);
		if (!picked) return [];
		if (options.requireCiteKey) requireCiteKey(picked);
		const { source, item, annotations } = await fetchItemDetails(
			picked.key,
			connection.web,
			options.cslStyle,
		);
		await enrichItem(app, item, importDate, source.csljson);
		return [{ item, annotations }];
	}

	const { db } = connection;
	const citeKeys = await getCiteKeys(db);
	if (!citeKeys.length) return [];

	const items = await getItemJSONAcrossLibraries(citeKeys, db);
	const csl = await fetchCSL(items, db);
	const ctx: BBTContext = { app, db, importDate, cslStyle: options.cslStyle };
	const prepared: PreparedItem[] = [];
	for (const item of items) {
		try {
			await processBBTItem(ctx, item, csl);
			const annotations = options.annotations
				? await getAnnotations(item, db)
				: new Map<never, never>();
			prepared.push({ item, annotations });
		} catch (e) {
			reportItemError(item, e);
		}
	}
	return prepared;
}

// ── Export to Markdown ────────────────────────────────────────────────────────

async function renderPath(template: string, data: ZoteroItem): Promise<string> {
	return sanitizeFilePath(await renderTemplate('', template, data));
}

async function renderMarkdownPath(format: ExportFormat, data: ZoteroItem): Promise<string> {
	const rendered = await renderPath(format.outputPathTemplate, applyBasicTemplates(data));
	if (!rendered) throw new Error('the output path template produced an empty path');
	return normalizePath(rendered);
}

// Copies the item's annotation images into the vault, stores the formatted
// annotations on its attachments, and returns the note paths it exports to.
async function prepareExport(
	app: App,
	{ settings, exportFormat }: ExportToMarkdownParams,
	{ item, annotations }: PreparedItem,
): Promise<string[]> {
	if (!item.attachments?.length) {
		return [await renderMarkdownPath(exportFormat, { annotations: [], ...item })];
	}

	const vaultRoot = getVaultRoot(app);
	const paths: string[] = [];
	for (const attachment of item.attachments) {
		const data = applyBasicTemplates({ annotations: [], ...attachment, ...item });
		const imageFolder = await renderPath(exportFormat.imageOutputPathTemplate ?? '', data);
		const imageRelativePath = imageFolder && normalizePath(imageFolder);
		const imageOutputPath = resolveInVault(vaultRoot, imageRelativePath);
		const imageBaseName =
			(await renderPath(exportFormat.imageBaseNameTemplate ?? '', data)) || 'image';

		let formatted: FormattedAnnotation[] = (annotations.get(attachment) ?? []).map((annotation) =>
			convertNativeAnnotation(
				annotation,
				attachment,
				imageOutputPath,
				imageRelativePath,
				imageBaseName,
				vaultRoot,
				settings.colorLabels,
			),
		);
		if (settings.shouldConcat) formatted = concatAnnotations(formatted);
		if (formatted.length) attachment.annotations = formatted;

		paths.push(
			await renderMarkdownPath(exportFormat, {
				annotations: formatted,
				...attachment,
				...item,
			}),
		);
	}
	return paths;
}

// Returns false if the user chose to keep the existing note.
async function writeNote(
	app: App,
	mdPath: string,
	template: string,
	item: ZoteroItem,
): Promise<boolean> {
	const existing = app.vault.getAbstractFileByPath(mdPath);
	const existingFile = existing instanceof TFile ? existing : null;
	const existingContent = existingFile ? await app.vault.read(existingFile) : '';

	const lastImportDate = getLastExport(existingContent);
	item.annotations = item.attachments?.find((a) => a.annotations?.length)?.annotations ?? [];
	item.lastImportDate = lastImportDate;
	item.lastExportDate = lastImportDate;
	item.isFirstImport = lastImportDate.valueOf() === 0;

	const data = withPersisted(applyBasicTemplates(item), existingContent);
	let rendered = await renderTemplate('', template, data);
	if (hasPersist(rendered)) rendered = appendExportDate(rendered);

	if (!existingFile) {
		await mkMDDir(app, mdPath);
		await app.vault.create(mdPath, rendered);
		return true;
	}

	if (existingContent.trim() && !keepsPersistedText(existingContent, rendered)) {
		const message = `"${mdPath}" already exists, and text you added to it may not be kept. Overwrite it?`;
		if (!(await confirmOverwrite(app, message))) return false;
		// The note may have been edited while the dialog was open
		if ((await app.vault.read(existingFile)) !== existingContent) {
			throw new Error('the note changed while waiting for confirmation; export it again');
		}
	}
	await app.vault.modify(existingFile, rendered);
	return true;
}

export async function exportToMarkdown(
	app: App,
	params: ExportToMarkdownParams,
): Promise<string[]> {
	const { connection, exportFormat } = params;
	const { template } = await getTemplates(app, params);
	if (!template) {
		new Notice(`No template found for export format "${exportFormat.name}"`, 10000);
		return [];
	}

	const prepared = await pickItems(app, connection, {
		cslStyle: exportFormat.cslStyle,
		annotations: true,
		requireCiteKey: true,
	});

	const toRender = new Map<string, ZoteroItem>();
	for (const p of prepared) {
		try {
			for (const mdPath of await prepareExport(app, params, p)) {
				if (!toRender.has(mdPath)) toRender.set(mdPath, p.item);
			}
		} catch (e) {
			reportItemError(p.item, e);
		}
	}

	const written: string[] = [];
	for (const [mdPath, item] of toRender) {
		try {
			if (await writeNote(app, mdPath, template, item)) written.push(mdPath);
		} catch (e) {
			new Notice(`Import failed for ${mdPath}: ${(e as Error).message}`, 7000);
			console.error(e);
		}
	}
	return written;
}

// ── Render citation template ───────────────────────────────────────────────────

export async function renderCiteTemplate(
	app: App,
	{ connection, format }: RenderCiteTemplateParams,
): Promise<string | null> {
	const prepared = await pickItems(app, connection, {
		cslStyle: format.cslStyle,
		annotations: false,
		requireCiteKey: true,
	});

	const output: string[] = [];
	for (const { item } of prepared) {
		try {
			const data = applyBasicTemplates({ attachment: item.attachments?.[0] ?? null, ...item });
			output.push(await renderTemplate('', format.template ?? '', data));
		} catch (e) {
			reportItemError(item, e);
		}
	}
	return output.length ? output.join(' ') : null;
}

// ── Data explorer ─────────────────────────────────────────────────────────────

export async function dataExplorerPrompt(
	app: App,
	connection: Connection,
): Promise<ZoteroItem[] | null> {
	const prepared = await pickItems(app, connection, { annotations: true, requireCiteKey: false });
	if (!prepared.length) return null;

	return prepared.map(({ item, annotations }) => {
		for (const [attachment, raw] of annotations) {
			attachment.annotations = raw.map((a) =>
				convertNativeAnnotation(a, attachment, '/output_path', 'output_path', 'base_name'),
			);
		}
		return applyBasicTemplates(item);
	});
}
