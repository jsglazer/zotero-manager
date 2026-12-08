// ── Citation formats ──────────────────────────────────────────────────────────

export type CitationFormatType =
	'latex' | 'biblatex' | 'pandoc' | 'formatted-citation' | 'formatted-bibliography' | 'template';

export interface CitationFormat {
	/** Stable command ID; see formats.ts. */
	id: string;
	name: string;
	format: CitationFormatType;
	command?: string;
	brackets?: boolean;
	cslStyle?: string;
	template?: string;
}

// ── Export formats ────────────────────────────────────────────────────────────

export interface ExportFormat {
	/** Stable command ID; see formats.ts. */
	id: string;
	name: string;
	outputPathTemplate: string;
	imageOutputPathTemplate: string;
	imageBaseNameTemplate: string;
	templatePath?: string;
	cslStyle?: string;
}

// ── Database / connection ─────────────────────────────────────────────────────

export type Database = 'Zotero' | 'Juris-M' | 'Custom';

export interface DatabaseWithPort {
	database: Database;
	port?: string;
}

export interface WebAPIConfig {
	apiKey: string;
	/** A numeric user ID, or `groups/<id>` for a group library. */
	libraryId: string;
}

// Where a command gets its Zotero data: local Better BibTeX, or the Web API
// when Zotero is not running.
export type Connection =
	{ mode: 'bbt'; db: DatabaseWithPort } | { mode: 'webapi'; web: WebAPIConfig };

// ── Settings ──────────────────────────────────────────────────────────────────

export type NotesToOpenAfterImport =
	'first-imported-note' | 'last-imported-note' | 'all-imported-notes';

export interface ZoteroManagerSettings {
	// Connection
	database: Database;
	port?: string;
	// Web API fallback
	/** Name of the entry in Obsidian's secret storage that holds the API key. */
	webApiSecretId?: string;
	webApiUserId?: string;
	// Citation
	citeFormats: CitationFormat[];
	citeSuggestTemplate: string;
	// Export
	exportFormats: ExportFormat[];
	// Notes
	noteImportFolder: string;
	openNoteAfterImport: boolean;
	whichNotesToOpenAfterImport: NotesToOpenAfterImport;
	// Annotations
	shouldConcat: boolean;
	colorLabels: Record<string, string>;
}

export const DEFAULT_COLOR_LABELS: Record<string, string> = {
	Yellow: 'Key',
	Red: 'Nav',
	Green: 'Argument',
	Blue: 'Background',
	Purple: 'Source',
	Magenta: 'Error',
	Orange: 'Definition',
	Gray: 'Date',
};

export const DEFAULT_SETTINGS: ZoteroManagerSettings = {
	database: 'Zotero',
	citeFormats: [],
	citeSuggestTemplate: '[[{{citekey}}]]',
	exportFormats: [],
	noteImportFolder: '',
	openNoteAfterImport: false,
	whichNotesToOpenAfterImport: 'first-imported-note',
	shouldConcat: false,
	colorLabels: { ...DEFAULT_COLOR_LABELS },
};

// ── Shared data structures ────────────────────────────────────────────────────

export interface CiteKey {
	key: string;
	library: number;
}

export interface CiteKeyExport {
	libraryID: number;
	citekey: string;
	title: string;
}

export interface ExportToMarkdownParams {
	settings: ZoteroManagerSettings;
	connection: Connection;
	exportFormat: ExportFormat;
}

export interface RenderCiteTemplateParams {
	connection: Connection;
	format: CitationFormat;
}
