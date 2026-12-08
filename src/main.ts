import { Editor, EditableFileView, Notice, Plugin, TFile } from 'obsidian';
import {
	CitationFormat,
	Connection,
	DatabaseWithPort,
	DEFAULT_SETTINGS,
	ExportFormat,
	WebAPIConfig,
	ZoteroManagerSettings,
} from './types';
import { connect, isBBTRunning, warnNoConnection } from './zotero/connection';
import { getCAYW, getCAYWJSON, getCiteKeyFromAny } from './zotero/cayw';
import {
	getAllCiteKeys,
	getAttachmentsFromCiteKey,
	getBibFromCiteKeys,
	getBibLaTeXFromCiteKeys,
	getCSLJSONFromCiteKeys,
	getItemJSONFromCiteKeys,
} from './zotero/jsonRPC';
import { getLocalURI } from './zotero/annotations';
import { getWebCitation, getWebItemLink } from './zotero/webAPI';
import { renderCiteTemplate, exportToMarkdown } from './export/export';
import { noteExportPrompt, insertNotesIntoCurrentDoc, filesFromNotes } from './export/exportNotes';
import { ensureFormatIds } from './formats';
import { ZoteroManagerSettingsTab } from './settings/settings';
import { CiteSuggest } from './ui/CiteSuggest';
import { pickWebItem } from './ui/WebSearchModal';
import { DataExplorerView, DATA_EXPLORER_VIEW } from './ui/DataExplorerView';
import { DataviewIntegration } from './dataview';
import type { ZoteroManagerAPI } from './api';

const CITE_CMD_PREFIX = 'zm-cite-';
const EXPORT_CMD_PREFIX = 'zm-export-';
const WEB_API_SECRET_ID = 'zotero-manager-web-api-key';

export default class ZoteroManager extends Plugin {
	settings!: ZoteroManagerSettings;
	dataview!: DataviewIntegration;
	api!: ZoteroManagerAPI;
	private citeSuggest!: CiteSuggest;
	// Format commands currently registered: command ID → command name
	private formatCommands = new Map<string, string>();

	private db(): DatabaseWithPort {
		return { database: this.settings.database, port: this.settings.port };
	}

	// Web API credentials, or null unless both the key and the library ID are set.
	webConfig(): WebAPIConfig | null {
		const { webApiSecretId, webApiUserId } = this.settings;
		const libraryId = webApiUserId?.trim();
		const apiKey = webApiSecretId ? this.app.secretStorage.getSecret(webApiSecretId) : null;
		return apiKey && libraryId ? { apiKey, libraryId } : null;
	}

	// Better BibTeX if it is running, else the Web API. Warns and returns null if
	// neither is available.
	async connect(): Promise<Connection | null> {
		const connection = await connect(this.db(), this.webConfig());
		if (!connection) warnNoConnection();
		return connection;
	}

	// Runs a command against Zotero, reporting anything it throws.
	private async withConnection(run: (connection: Connection) => Promise<void>) {
		try {
			const connection = await this.connect();
			if (connection) await run(connection);
		} catch (e) {
			console.error(e);
			new Notice(`Zotero Manager: ${(e as Error).message}`, 10000);
		}
	}

	async onload() {
		await this.loadSettings();

		this.api = {
			version: 1,
			isAvailable: () => isBBTRunning(this.db(), true),
			getBibliography: (keys, opts) =>
				getBibFromCiteKeys(keys, this.db(), opts?.cslStyle, opts?.format ?? 'html'),
			getCitation: (format) => getCAYW(format, this.db()),
			getItemJSON: (keys, libraryID) => getItemJSONFromCiteKeys(keys, this.db(), libraryID),
			getCSLJSON: (keys, libraryID) => getCSLJSONFromCiteKeys(keys, this.db(), libraryID),
			getBibLaTeX: (keys, libraryID) => getBibLaTeXFromCiteKeys(keys, this.db(), libraryID),
			getAllCiteKeys: (force) => getAllCiteKeys(this.db(), force),
		};

		this.addSettingTab(new ZoteroManagerSettingsTab(this.app, this));

		this.registerView(DATA_EXPLORER_VIEW, (leaf) => new DataExplorerView(leaf, this));

		this.citeSuggest = new CiteSuggest(this.app, this.settings);
		this.registerEditorSuggest(this.citeSuggest);

		this.dataview = new DataviewIntegration(this);
		this.app.workspace.onLayoutReady(() => this.dataview.setup());

		this.reconcileCommands();

		// Built-in commands
		this.addCommand({
			id: 'zm-insert-notes',
			name: 'Insert notes into current document',
			editorCallback: (editor) =>
				this.withConnection(async (connection) => {
					const notes = await noteExportPrompt(
						this.app,
						connection,
						this.app.workspace.getActiveFile()?.parent?.path,
						this.settings.colorLabels,
					);
					if (notes) insertNotesIntoCurrentDoc(editor, notes);
				}),
		});

		this.addCommand({
			id: 'zm-import-notes',
			name: 'Import notes',
			callback: () =>
				this.withConnection(async (connection) => {
					const notes = await noteExportPrompt(
						this.app,
						connection,
						this.settings.noteImportFolder,
						this.settings.colorLabels,
						true,
					);
					if (!notes) return;
					const imported = await filesFromNotes(this.app, this.settings.noteImportFolder, notes);
					for (const { path, citekey } of imported) {
						this.dataview.injectForImportedNote(path, citekey);
					}
					await this.openNotes(imported.map((i) => i.path));
				}),
		});

		this.addCommand({
			id: 'zm-data-explorer',
			name: 'Open data explorer',
			callback: () => this.activateDataExplorer(),
		});

		this.addCommand({
			id: 'zm-refresh-citekeys',
			name: 'Refresh cite key cache',
			callback: () => this.citeSuggest.refreshKeys(true),
		});

		this.addCommand({
			id: 'zm-create-zotero-link',
			name: 'Create Zotero link',
			editorCallback: (editor) =>
				this.withConnection(async (connection) => {
					const links = await this.pickItemLinks(connection);
					if (!links) return;
					if (!links.length) {
						new Notice('Could not build a Zotero link for the selected item');
						return;
					}
					editor.replaceSelection(links.map((link) => `[Open in Zotero](${link})`).join(' '));
				}),
		});
	}

	// Links to the items the user picks; null if the picker was cancelled.
	private async pickItemLinks(connection: Connection): Promise<string[] | null> {
		if (connection.mode === 'webapi') {
			const item = await pickWebItem(this.app, connection.web);
			return item && [await getWebItemLink(item, connection.web)];
		}

		const items = await getCAYWJSON(connection.db);
		if (!items?.length) return null;

		const links: string[] = [];
		for (const item of items) {
			// Prefer opening the item's PDF directly in the reader; fall back to
			// just selecting the item in the library if it has no PDF attachment.
			let link: string | undefined;
			const citeKey = getCiteKeyFromAny(item);
			if (citeKey) {
				const attachments = await getAttachmentsFromCiteKey(citeKey, connection.db);
				const pdf = attachments?.find((a) => a.path?.endsWith('.pdf'));
				link = pdf?.open ?? (pdf?.uri ? getLocalURI('open-pdf', pdf.uri) : undefined);
			}
			link ??= item.select ?? (item.uri ? getLocalURI('select', item.uri) : undefined);
			if (link) links.push(link);
		}
		return links;
	}

	// ── Format commands ───────────────────────────────────────────────────────

	private async insertCitation(editor: Editor, format: CitationFormat) {
		await this.withConnection(async (connection) => {
			let result: string | null;
			if (format.format === 'template' && format.template?.trim()) {
				result = await renderCiteTemplate(this.app, { connection, format });
			} else if (connection.mode === 'bbt') {
				result = await getCAYW(format, connection.db);
			} else {
				const item = await pickWebItem(this.app, connection.web);
				result = item && (await getWebCitation(item, format, connection.web));
			}
			if (result === null) return;
			editor.replaceSelection(result);
			await this.dataview.injectForActiveFile();
		});
	}

	private async exportWithFormat(exportFormat: ExportFormat) {
		await this.withConnection(async (connection) => {
			const paths = await exportToMarkdown(this.app, {
				settings: this.settings,
				connection,
				exportFormat,
			});
			await this.openNotes(paths);
		});
	}

	// Makes the registered commands match the configured formats. Called on load and
	// whenever settings are saved. Command IDs come from the format's stable ID, so a
	// rename re-registers the command under the same ID and hotkeys keep working.
	reconcileCommands() {
		const { citeFormats, exportFormats } = this.settings;
		const wanted = new Map<
			string,
			{ name: string; register: (id: string, name: string) => void }
		>();

		for (const { id: formatId, name } of citeFormats) {
			wanted.set(`${CITE_CMD_PREFIX}${formatId}`, {
				name: `Insert citation: ${name}`,
				register: (id, commandName) =>
					this.addCommand({
						id,
						name: commandName,
						editorCallback: async (editor) => {
							const format = this.settings.citeFormats.find((f) => f.id === formatId);
							if (format) await this.insertCitation(editor, format);
						},
					}),
			});
		}
		for (const { id: formatId, name } of exportFormats) {
			wanted.set(`${EXPORT_CMD_PREFIX}${formatId}`, {
				name: `Export to Markdown: ${name}`,
				register: (id, commandName) =>
					this.addCommand({
						id,
						name: commandName,
						callback: async () => {
							const format = this.settings.exportFormats.find((f) => f.id === formatId);
							if (format) await this.exportWithFormat(format);
						},
					}),
			});
		}

		for (const [id, name] of [...this.formatCommands]) {
			if (wanted.get(id)?.name === name) continue;
			this.removeCommand(id);
			this.formatCommands.delete(id);
		}
		for (const [id, { name, register }] of wanted) {
			if (this.formatCommands.has(id)) continue;
			register(id, name);
			this.formatCommands.set(id, name);
		}
	}

	// ── Open notes after import ───────────────────────────────────────────────

	async openNotes(paths: string[]) {
		if (!this.settings.openNoteAfterImport || !paths.length) return;

		let toOpen: string[] = [];
		switch (this.settings.whichNotesToOpenAfterImport) {
			case 'first-imported-note':
				toOpen = [paths[0]];
				break;
			case 'last-imported-note':
				toOpen = [paths[paths.length - 1]];
				break;
			case 'all-imported-notes':
				toOpen = paths;
				break;
		}

		await new Promise((r) => setTimeout(r, 500));

		const leaves = this.app.workspace.getLeavesOfType('markdown');
		for (const p of toOpen) {
			const file = this.app.vault.getAbstractFileByPath(p);
			const existing = leaves.find((l) => (l.view as EditableFileView).file?.path === p);
			if (existing) {
				void this.app.workspace.revealLeaf(existing);
			} else if (file instanceof TFile) {
				await this.app.workspace.getLeaf(true).openFile(file);
			}
		}
	}

	// ── Data explorer ─────────────────────────────────────────────────────────

	async activateDataExplorer() {
		this.app.workspace.detachLeavesOfType(DATA_EXPLORER_VIEW);
		const leaf = this.app.workspace.getRightLeaf(false);
		if (leaf) {
			await leaf.setViewState({ type: DATA_EXPLORER_VIEW });
			void this.app.workspace.revealLeaf(leaf);
		}
	}

	// ── Settings ──────────────────────────────────────────────────────────────

	async loadSettings() {
		const data = (await this.loadData()) as
			(Partial<ZoteroManagerSettings> & { webApiKey?: string }) | null;
		this.settings = Object.assign(structuredClone(DEFAULT_SETTINGS), data);

		const citeIdsAdded = ensureFormatIds(this.settings.citeFormats);
		const exportIdsAdded = ensureFormatIds(this.settings.exportFormats);
		const keyMoved = this.moveApiKeyToSecretStorage();
		if (citeIdsAdded || exportIdsAdded || keyMoved) await this.saveData(this.settings);
	}

	// Versions before 1.1.19 kept the API key in data.json. The old copy is deleted
	// only once secret storage returns a key. Returns true if settings changed.
	private moveApiKeyToSecretStorage(): boolean {
		const settings = this.settings as ZoteroManagerSettings & { webApiKey?: string };
		if (settings.webApiKey === undefined) return false;
		if (settings.webApiKey) {
			try {
				const { secretStorage } = this.app;
				if (!secretStorage.getSecret(WEB_API_SECRET_ID)) {
					secretStorage.setSecret(WEB_API_SECRET_ID, settings.webApiKey);
				}
				if (!secretStorage.getSecret(WEB_API_SECRET_ID)) throw new Error('secret was not stored');
			} catch (e) {
				console.error('zotero-manager: could not move the API key to secret storage', e);
				return false;
			}
			settings.webApiSecretId ??= WEB_API_SECRET_ID;
		}
		delete settings.webApiKey;
		return true;
	}

	async saveSettings() {
		await this.saveData(this.settings);
		if (this.citeSuggest) this.citeSuggest.updateSettings(this.settings);
		this.reconcileCommands();
	}
}
