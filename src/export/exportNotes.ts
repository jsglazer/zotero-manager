import { App, Editor, Notice, TFile, TFolder, htmlToMarkdown, normalizePath } from 'obsidian';
import path from 'path';
import { Connection, DatabaseWithPort, WebAPIConfig } from '../types';
import { copyAnnotationImage, getVaultRoot } from '../helpers';
import { getColorCategory, getLocalURI } from '../zotero/annotations';
import { getCiteKeys } from '../zotero/cayw';
import { getAttachmentsFromCiteKey, getNotesFromCiteKeys } from '../zotero/jsonRPC';
import type { ZoteroAnnotation, ZoteroAttachment } from '../zotero/data';
import { fetchItemDetails, getSyncedCiteKey, requireCiteKey } from '../zotero/webAPI';
import { confirmOverwrite } from '../ui/ConfirmModal';
import { pickWebItem } from '../ui/WebSearchModal';
import { mkMDDir, sanitizeFilePath } from './template.helpers';

// ── HTML note processing ──────────────────────────────────────────────────────

export async function processZoteroAnnotationNotes(
	app: App,
	noteStr: string,
	attachments: Record<string, string>,
	destination?: string,
): Promise<string> {
	const parsed = new DOMParser().parseFromString(noteStr, 'text/html');
	const annots = parsed.querySelectorAll('[data-annotation]');
	const cites = parsed.querySelectorAll('[data-citation]');

	for (const annot of Array.from(annots)) {
		try {
			const params = (annot as HTMLElement).dataset.annotation;
			const json = params ? JSON.parse(decodeURIComponent(params)) : null;
			if (!json) continue;

			const isImage = annot instanceof HTMLImageElement;
			if (isImage) {
				const imagePath = attachments[json.annotationKey];
				if (imagePath) {
					const destPath = await getAvailablePathForAttachments(
						app,
						json.annotationKey,
						path.extname(imagePath).slice(1),
						destination,
					);
					if (!copyAnnotationImage(getVaultRoot(app), imagePath, json.annotationKey, destPath)) {
						new Notice('Error: unable to copy annotation image from Zotero into your vault', 7000);
					}
					annot.src = destPath;
				}
			}

			const linkEl = document.createElement('a');
			linkEl.textContent = 'Go to annotation';
			linkEl.href = getLocalURI('open-pdf', json.attachmentURI, {
				page: json.pageLabel,
				annotation: json.annotationKey,
			});

			if (isImage) {
				annot.insertAdjacentElement('afterend', linkEl);
				annot.insertAdjacentElement('afterend', document.createElement('br'));
			} else {
				annot.insertAdjacentElement('beforebegin', linkEl);
				const sp = document.createElement('span');
				sp.textContent = ' ';
				annot.insertAdjacentElement('beforebegin', sp);
			}
		} catch (e) {
			console.error(e);
		}
	}

	for (const cite of Array.from(cites)) {
		try {
			const params = (cite as HTMLElement).dataset.citation;
			const json = params ? JSON.parse(decodeURIComponent(params)) : null;
			if (!json?.citationItems?.[0]?.uris?.[0]) continue;

			const citeSpan = cite.querySelector('span');
			if (!citeSpan) continue;

			const text = citeSpan.textContent ?? '';
			citeSpan.innerHTML = '';
			const a = document.createElement('a');
			a.textContent = text;
			a.href = getLocalURI('select', json.citationItems[0].uris[0]);
			citeSpan.appendChild(a);
		} catch (e) {
			console.error(e);
		}
	}

	return parsed.body.innerHTML;
}

async function getAvailablePathForAttachments(
	app: App,
	base: string,
	extension: string,
	destination?: string,
): Promise<string> {
	let folderPath: string = (app.vault as any).getConfig('attachmentFolderPath') ?? '';
	const sameFolder = folderPath === '.' || folderPath === './';
	let subfolder: string | null = null;
	if (folderPath.startsWith('./')) subfolder = folderPath.slice(2);

	if (sameFolder) {
		folderPath = destination ?? '';
	} else if (subfolder) {
		folderPath = path.join(destination ?? '', subfolder);
	}

	folderPath = normalizePath(folderPath);
	const folder = (app.vault as any).getAbstractFileByPathInsensitive(folderPath);

	if (!folder && subfolder) {
		await app.vault.createFolder(folderPath);
	}

	if (!(folder instanceof TFolder)) return `${base}.${extension}`;
	return `${(folder as any).getParentPrefix?.() ?? ''}${base}.${extension}`;
}

// ── Native annotation formatter ───────────────────────────────────────────────

function formatNativeAnnotation(
	annot: ZoteroAnnotation,
	attachment: ZoteroAttachment,
	colorLabels?: Record<string, string>,
): string {
	const colorCategory = getColorCategory(annot.annotationColor ?? '#ffff00');
	const color = colorLabels?.[colorCategory] ?? colorCategory;
	const page = annot.annotationPageLabel ?? '';
	const uri = attachment.uri
		? getLocalURI('open-pdf', attachment.uri, { page, annotation: annot.key })
		: '';
	const link = uri ? `[Go to annotation](${uri})` : '';
	const pageStr = page ? ` — p. ${page}` : '';

	const lines: string[] = [];

	switch (annot.annotationType) {
		case 'highlight':
		case 'underline': {
			lines.push(`## ${color}${pageStr}`);
			const parts: string[] = [];
			if (annot.annotationText) parts.push(annot.annotationText);
			if (annot.annotationComment) parts.push(annot.annotationComment);
			if (parts.length === 1) {
				lines.push(parts[0]);
			} else if (parts.length > 1) {
				lines.push(parts.map((p) => `- ${p}`).join('\n'));
			}
			break;
		}
		case 'note': {
			lines.push(`## Note${pageStr}`);
			if (annot.annotationComment) lines.push(annot.annotationComment);
			break;
		}
		case 'image': {
			lines.push(`## Image${pageStr}`);
			if (annot.annotationComment) lines.push(annot.annotationComment);
			break;
		}
		default: {
			lines.push(`## Annotation${pageStr}`);
			if (annot.annotationComment) lines.push(annot.annotationComment);
		}
	}

	if (link) lines.push(link);
	return lines.join('\n\n');
}

// ── Note export prompt ────────────────────────────────────────────────────────

interface NoteSource {
	/** Cite key, or the Zotero item key if the item has none. */
	key: string;
	/** Zotero notes, as HTML. */
	notes: string[];
	attachments: Array<{ attachment: ZoteroAttachment; annotations: ZoteroAnnotation[] }>;
}

async function pickBBTNotes(db: DatabaseWithPort): Promise<NoteSource[] | null> {
	const citeKeys = await getCiteKeys(db);
	if (!citeKeys.length) return null;

	const notes = (await getNotesFromCiteKeys(citeKeys, db)) ?? {};
	const sources: NoteSource[] = [];
	for (const ck of citeKeys) {
		const attachments = (await getAttachmentsFromCiteKey(ck, db)) ?? [];
		sources.push({
			key: ck.key,
			notes: notes[ck.key] ?? [],
			attachments: attachments.map((a) => ({ attachment: a, annotations: a.annotations ?? [] })),
		});
	}
	return sources;
}

async function pickWebNotes(
	app: App,
	web: WebAPIConfig,
	needCiteKey: boolean,
): Promise<NoteSource[] | null> {
	const picked = await pickWebItem(app, web);
	if (!picked) return null;
	const key = needCiteKey ? requireCiteKey(picked) : (getSyncedCiteKey(picked) ?? picked.key);
	const { item, annotations } = await fetchItemDetails(picked.key, web);
	return [
		{
			key,
			notes: (item.notes ?? []).flatMap((n) => n.note ?? []),
			attachments: Array.from(annotations, ([attachment, a]) => ({ attachment, annotations: a })),
		},
	];
}

// Markdown notes and annotations of the items the user picks, by cite key.
// `needCiteKey` rejects Web API items without one, for callers that name files
// after it.
export async function noteExportPrompt(
	app: App,
	connection: Connection,
	destination?: string,
	colorLabels?: Record<string, string>,
	needCiteKey = false,
): Promise<Record<string, string> | undefined> {
	const sources =
		connection.mode === 'bbt'
			? await pickBBTNotes(connection.db)
			: await pickWebNotes(app, connection.web, needCiteKey);
	if (!sources) return;

	const notesMarkdown: Record<string, string> = {};
	for (const { key, notes, attachments } of sources) {
		const images: Record<string, string> = {};
		const annotations: string[] = [];
		for (const a of attachments) {
			for (const annot of a.annotations) {
				if (annot.annotationType === 'image' && annot.key) {
					images[annot.key] = annot.annotationImagePath ?? '';
				}
				annotations.push(formatNativeAnnotation(annot, a.attachment, colorLabels));
			}
		}

		const parts: string[] = [];
		for (const note of notes) {
			parts.push(
				htmlToMarkdown(await processZoteroAnnotationNotes(app, note, images, destination)),
			);
		}
		if (annotations.length) parts.push('## Annotations\n\n' + annotations.join('\n\n'));
		if (parts.length) notesMarkdown[key] = parts.filter(Boolean).join('\n\n');
	}

	if (!Object.keys(notesMarkdown).length) {
		new Notice('No notes or annotations found for selected items', 7000);
		return;
	}

	return notesMarkdown;
}

// ── Insert / import ───────────────────────────────────────────────────────────

export function insertNotesIntoCurrentDoc(editor: Editor, notes: Record<string, string>): void {
	editor.replaceSelection(Object.values(notes).join('\n\n'));
}

export async function filesFromNotes(
	app: App,
	folder: string,
	notes: Record<string, string>,
): Promise<Array<{ path: string; citekey: string }>> {
	const results: Array<{ path: string; citekey: string }> = [];
	for (const [citekey, content] of Object.entries(notes)) {
		const file = await newNoteFile(app, folder, citekey, content);
		if (!file) break;
		results.push({ path: file.path, citekey });
	}
	return results;
}

async function newNoteFile(
	app: App,
	folder: string,
	citeKey: string,
	content: string,
): Promise<TFile | null> {
	const filePath = normalizePath(sanitizeFilePath(`${folder}/${citeKey}.md`));
	let file = app.vault.getAbstractFileByPath(filePath) as TFile | null;
	try {
		if (file) {
			const confirmed = await confirmOverwrite(app, `"${filePath}" already exists. Overwrite it?`);
			if (!confirmed) return null;
			await app.vault.modify(file, content);
		} else {
			await mkMDDir(app, filePath);
			file = await app.vault.create(filePath, content);
		}
	} catch (e) {
		new Notice(`Error creating file "${filePath}": ${(e as Error).message}`, 10000);
		return null;
	}
	return file;
}
