import { App, Notice, PluginSettingTab, SecretComponent, Setting, TextComponent } from 'obsidian';
import type ZoteroManager from '../main';
import { CitationFormat, DEFAULT_COLOR_LABELS, ExportFormat } from '../types';
import { isBBTRunning } from '../zotero/connection';
import { getColorLabelsFromEnhancedNotes } from '../zotero/enhancedNotes';
import { newFormatId } from '../formats';
import { validateWebApi } from '../zotero/webAPI';
import { FolderSuggest } from '../ui/FolderSuggest';
import { FileSuggest } from '../ui/FileSuggest';

export class ZoteroManagerSettingsTab extends PluginSettingTab {
	plugin: ZoteroManager;
	private colorLabelInputs: Record<string, TextComponent> = {};
	private commitName: (() => void) | null = null;

	constructor(app: App, plugin: ZoteroManager) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		// ── Connection ──────────────────────────────────────────────────────────
		containerEl.createEl('h2', { text: 'Connection' });

		const dbSetting = new Setting(containerEl)
			.setName('Database')
			.setDesc('Which Zotero-compatible application to connect to.')
			.addDropdown((dd) =>
				dd
					.addOption('Zotero', 'Zotero')
					.addOption('Juris-M', 'Juris-M')
					.addOption('Custom', 'Custom port')
					.setValue(this.plugin.settings.database)
					.onChange(async (v) => {
						this.plugin.settings.database = v as any;
						await this.plugin.saveSettings();
						this.display();
					})
			);

		// Connection status badge
		const badge = dbSetting.controlEl.createEl('span', {
			text: 'Checking…',
			cls: 'zm-connection-badge zm-connection-checking',
		});
		const db = { database: this.plugin.settings.database, port: this.plugin.settings.port };
		void isBBTRunning(db, true).then((running) => {
			badge.setText(running ? 'Linked' : 'Not Linked');
			badge.className = `zm-connection-badge ${running ? 'zm-connection-linked' : 'zm-connection-unlinked'}`;
		});

		if (this.plugin.settings.database === 'Custom') {
			new Setting(containerEl)
				.setName('Custom port')
				.setDesc('Port for the Better BibTeX HTTP server.')
				.addText((t) =>
					t
						.setPlaceholder('23119')
						.setValue(this.plugin.settings.port ?? '')
						.onChange(async (v) => {
							this.plugin.settings.port = v;
							await this.plugin.saveSettings();
						})
				);
		}

		// ── Web API fallback ────────────────────────────────────────────────────
		containerEl.createEl('h2', { text: 'Zotero Web API (fallback)' });
		containerEl.createEl('p', {
			text: 'Used automatically when Zotero is not running locally. You pick items from a search box in Obsidian; annotation images and related items are not available.',
			cls: 'setting-item-description',
		});

		const apiKeySetting = new Setting(containerEl)
			.setName('API key')
			.setDesc(
				"Your Zotero Web API key (from zotero.org/settings/keys). Kept in Obsidian's secret storage on this device, not in the vault.",
			)
			.addComponent((el) =>
				new SecretComponent(this.app, el)
					.setValue(this.plugin.settings.webApiSecretId ?? '')
					.onChange(async (id) => {
						this.plugin.settings.webApiSecretId = id || undefined;
						resetApiBadge();
						await this.plugin.saveSettings();
					}),
			)
			.addButton((btn) =>
				btn.setButtonText('Test').onClick(async () => {
					const web = this.plugin.webConfig();
					if (!web) {
						setApiBadge('Key or ID missing', 'unlinked');
						return;
					}
					btn.setDisabled(true);
					setApiBadge('Checking…', 'checking');
					const valid = await validateWebApi(web);
					setApiBadge(valid ? 'Valid' : 'Invalid', valid ? 'linked' : 'unlinked');
					btn.setDisabled(false);
				}),
			);

		const apiBadge = apiKeySetting.controlEl.createEl('span');
		const setApiBadge = (text: string, state: 'checking' | 'linked' | 'unlinked') => {
			apiBadge.setText(text);
			apiBadge.className = `zm-connection-badge zm-connection-${state}`;
		};
		const resetApiBadge = () => setApiBadge('Not tested', 'checking');
		resetApiBadge();

		new Setting(containerEl)
			.setName('User / group ID')
			.setDesc('Your numeric Zotero user ID, or groups/ID for a group library.')
			.addText((t) =>
				t
					.setPlaceholder('e.g. 1234567 or groups/7654321')
					.setValue(this.plugin.settings.webApiUserId ?? '')
					.onChange(async (v) => {
						this.plugin.settings.webApiUserId = v;
						resetApiBadge();
						await this.plugin.saveSettings();
					})
			);

		// ── Citation formats ────────────────────────────────────────────────────
		containerEl.createEl('h2', { text: 'Citation formats' });
		containerEl.createEl('p', {
			text: 'Each format becomes an Obsidian command that inserts a citation at the cursor.',
			cls: 'setting-item-description',
		});

		for (const [i, fmt] of this.plugin.settings.citeFormats.entries()) {
			this.renderCiteFormat(containerEl, fmt, i);
		}

		new Setting(containerEl).addButton((btn) =>
			btn
				.setButtonText('+ Add citation format')
				.setCta()
				.onClick(async () => {
					this.plugin.settings.citeFormats.push({
						id: newFormatId(),
						name: `Format ${this.plugin.settings.citeFormats.length + 1}`,
						format: 'pandoc',
					});
					await this.plugin.saveSettings();
					this.display();
				})
		);

		// ── Export formats ──────────────────────────────────────────────────────
		containerEl.createEl('h2', { text: 'Export formats' });
		containerEl.createEl('p', {
			text: 'Each format becomes an Obsidian command that exports selected Zotero items to Markdown.',
			cls: 'setting-item-description',
		});

		for (const [i, fmt] of this.plugin.settings.exportFormats.entries()) {
			this.renderExportFormat(containerEl, fmt, i);
		}

		new Setting(containerEl).addButton((btn) =>
			btn
				.setButtonText('+ Add export format')
				.setCta()
				.onClick(async () => {
					this.plugin.settings.exportFormats.push({
						id: newFormatId(),
						name: `Export ${this.plugin.settings.exportFormats.length + 1}`,
						outputPathTemplate: '{{citekey}}.md',
						imageOutputPathTemplate: 'images/{{citekey}}',
						imageBaseNameTemplate: '{{citekey}}-{{page}}',
					});
					await this.plugin.saveSettings();
					this.display();
				})
		);

		// ── Notes ───────────────────────────────────────────────────────────────
		containerEl.createEl('h2', { text: 'Notes' });

		new Setting(containerEl)
			.setName('Note import folder')
			.setDesc('Vault path where imported Zotero notes are saved.')
			.addText((t) => {
				t.setPlaceholder('e.g. Zotero/Notes').setValue(this.plugin.settings.noteImportFolder);
				new FolderSuggest(this.app, t.inputEl);
				t.onChange(async (v) => {
					this.plugin.settings.noteImportFolder = v;
					await this.plugin.saveSettings();
				});
				return t;
			});

		new Setting(containerEl)
			.setName('Open note after import')
			.addToggle((tg) =>
				tg
					.setValue(this.plugin.settings.openNoteAfterImport)
					.onChange(async (v) => {
						this.plugin.settings.openNoteAfterImport = v;
						await this.plugin.saveSettings();
						this.display();
					})
			);

		if (this.plugin.settings.openNoteAfterImport) {
			new Setting(containerEl)
				.setName('Which note to open')
				.addDropdown((dd) =>
					dd
						.addOption('first-imported-note', 'First')
						.addOption('last-imported-note', 'Last')
						.addOption('all-imported-notes', 'All')
						.setValue(this.plugin.settings.whichNotesToOpenAfterImport)
						.onChange(async (v) => {
							this.plugin.settings.whichNotesToOpenAfterImport = v as any;
							await this.plugin.saveSettings();
						})
				);
		}

		// ── Autocomplete ────────────────────────────────────────────────────────
		containerEl.createEl('h2', { text: 'Cite key autocomplete' });

		new Setting(containerEl)
			.setName('Insertion template')
			.setDesc('Template used when a suggestion is selected. Use {{citekey}}, {{title}}, etc.')
			.addText((t) =>
				t
					.setPlaceholder('[[{{citekey}}]]')
					.setValue(this.plugin.settings.citeSuggestTemplate)
					.onChange(async (v) => {
						this.plugin.settings.citeSuggestTemplate = v;
						await this.plugin.saveSettings();
					})
			);

		// ── Annotations ─────────────────────────────────────────────────────────
		containerEl.createEl('h2', { text: 'Annotations' });

		new Setting(containerEl)
			.setName('Concatenate annotations')
			.setDesc('Merge consecutive annotations whose comment starts with "+ ".')
			.addToggle((tg) =>
				tg
					.setValue(this.plugin.settings.shouldConcat)
					.onChange(async (v) => {
						this.plugin.settings.shouldConcat = v;
						await this.plugin.saveSettings();
					})
			);

		containerEl.createEl('h3', { text: 'Color labels' });
		containerEl.createEl('p', {
			text: 'Rename Zotero annotation colors on import. The left column shows the fixed Zotero color name; the right column is the label used in your notes.',
			cls: 'setting-item-description',
		});

		new Setting(containerEl)
			.setName('Sync from Enhanced Notes')
			.setDesc(
				'Fetch color labels from the Enhanced Notes Zotero plugin, if installed and running, and use them below.',
			)
			.addButton((btn) =>
				btn.setButtonText('Sync now').onClick(async () => {
					const db = { database: this.plugin.settings.database, port: this.plugin.settings.port };
					const synced = await getColorLabelsFromEnhancedNotes(db);
					if (!synced || !Object.keys(synced).length) {
						new Notice(
							'Could not reach Enhanced Notes. Ensure Zotero is running with Enhanced Notes installed and enabled.',
							7000,
						);
						return;
					}
					Object.assign(this.plugin.settings.colorLabels, synced);
					await this.plugin.saveSettings();
					new Notice(`Synced ${Object.keys(synced).length} color label(s) from Enhanced Notes.`);
					// Update the existing text fields in place instead of calling
					// this.display() — a full re-render resets scroll position in
					// Obsidian's settings modal, burying this list below the fold.
					for (const [zoteroColor, value] of Object.entries(synced)) {
						this.colorLabelInputs[zoteroColor]?.setValue(value);
					}
				}),
			);

		this.colorLabelInputs = {};
		const colorLabels = this.plugin.settings.colorLabels ?? {};
		for (const zoteroColor of Object.keys(DEFAULT_COLOR_LABELS)) {
			new Setting(containerEl)
				.setName(zoteroColor)
				.addText((t) => {
					this.colorLabelInputs[zoteroColor] = t;
					return t
						.setPlaceholder(DEFAULT_COLOR_LABELS[zoteroColor])
						.setValue(colorLabels[zoteroColor] ?? DEFAULT_COLOR_LABELS[zoteroColor])
						.onChange(async (v) => {
							this.plugin.settings.colorLabels[zoteroColor] = v || DEFAULT_COLOR_LABELS[zoteroColor];
							await this.plugin.saveSettings();
						});
				});
		}
	}

	// Closing settings can skip the blur event of a focused field
	hide(): void {
		this.commitName?.();
		super.hide();
	}

	// Saves a format's name when the field loses focus rather than on every
	// keystroke, because each save renames the format's command.
	private bindFormatName(
		text: TextComponent,
		fmt: CitationFormat | ExportFormat,
		heading: Setting,
		label: string,
	) {
		const commit = () => {
			this.commitName = null;
			const name = text.getValue().trim();
			if (!name) text.setValue(fmt.name);
			if (!name || name === fmt.name) return;
			fmt.name = name;
			heading.setName(`${label}: ${name}`);
			void this.plugin.saveSettings();
		};
		text
			.setPlaceholder('Name')
			.setValue(fmt.name)
			.onChange(() => (this.commitName = commit));
		text.inputEl.addEventListener('blur', commit);
	}

	private renderCiteFormat(el: HTMLElement, fmt: CitationFormat, index: number) {
		const heading = new Setting(el).setName(`Citation format: ${fmt.name}`);
		heading
			.addText((t) => this.bindFormatName(t, fmt, heading, 'Citation format'))
			.addDropdown((dd) =>
				dd
					.addOption('pandoc', 'Pandoc')
					.addOption('latex', 'LaTeX')
					.addOption('biblatex', 'BibLaTeX')
					.addOption('formatted-citation', 'Formatted citation')
					.addOption('formatted-bibliography', 'Formatted bibliography')
					.addOption('template', 'Template')
					.setValue(fmt.format)
					.onChange(async (v) => {
						this.plugin.settings.citeFormats[index].format = v as any;
						await this.plugin.saveSettings();
						this.display();
					})
			)
			.addButton((btn) =>
				btn
					.setIcon('trash')
					.setTooltip('Remove')
					.onClick(async () => {
						this.plugin.settings.citeFormats.splice(index, 1);
						await this.plugin.saveSettings();
						this.display();
					})
			);

		if (fmt.format === 'template') {
			new Setting(el)
				.setName('Template')
				.setDesc('Nunjucks template. Available: citekey, title, authors, year, etc.')
				.addTextArea((ta) =>
					ta
						.setValue(fmt.template ?? '')
						.onChange(async (v) => {
							this.plugin.settings.citeFormats[index].template = v;
							await this.plugin.saveSettings();
						})
				);
		}

		if (fmt.format === 'formatted-citation' || fmt.format === 'formatted-bibliography') {
			new Setting(el)
				.setName('CSL style')
				.setDesc('Citation style ID (leave blank to use Zotero default).')
				.addText((t) =>
					t
						.setPlaceholder('e.g. apa')
						.setValue(fmt.cslStyle ?? '')
						.onChange(async (v) => {
							this.plugin.settings.citeFormats[index].cslStyle = v;
							await this.plugin.saveSettings();
						})
				);
		}

		if (fmt.format === 'latex' || fmt.format === 'biblatex') {
			new Setting(el)
				.setName('Command')
				.setDesc('LaTeX/BibLaTeX cite command (e.g. cite, autocite, parencite).')
				.addText((t) =>
					t
						.setPlaceholder(fmt.format === 'latex' ? 'cite' : 'autocite')
						.setValue(fmt.command ?? '')
						.onChange(async (v) => {
							this.plugin.settings.citeFormats[index].command = v;
							await this.plugin.saveSettings();
						})
				);
		}

		if (fmt.format === 'pandoc') {
			new Setting(el)
				.setName('Brackets')
				.setDesc('Wrap citation in square brackets.')
				.addToggle((tg) =>
					tg
						.setValue(fmt.brackets ?? false)
						.onChange(async (v) => {
							this.plugin.settings.citeFormats[index].brackets = v;
							await this.plugin.saveSettings();
						})
				);
		}
	}

	private renderExportFormat(el: HTMLElement, fmt: ExportFormat, index: number) {
		const heading = new Setting(el).setName(`Export format: ${fmt.name}`);
		heading
			.addText((t) => this.bindFormatName(t, fmt, heading, 'Export format'))
			.addButton((btn) =>
				btn
					.setIcon('trash')
					.setTooltip('Remove')
					.onClick(async () => {
						this.plugin.settings.exportFormats.splice(index, 1);
						await this.plugin.saveSettings();
						this.display();
					})
			);

		new Setting(el)
			.setName('Template path')
			.setDesc('Vault path to the Nunjucks template file.')
			.addText((t) => {
				t.setPlaceholder('Templates/zotero.md').setValue(fmt.templatePath ?? '');
				new FileSuggest(this.app, t.inputEl);
				t.onChange(async (v) => {
					this.plugin.settings.exportFormats[index].templatePath = v;
					await this.plugin.saveSettings();
				});
				return t;
			});

		new Setting(el)
			.setName('Output path template')
			.setDesc('Nunjucks template for the output file path.')
			.addText((t) =>
				t
					.setPlaceholder('{{citekey}}.md')
					.setValue(fmt.outputPathTemplate)
					.onChange(async (v) => {
						this.plugin.settings.exportFormats[index].outputPathTemplate = v;
						await this.plugin.saveSettings();
					})
			);

		new Setting(el)
			.setName('Image output path template')
			.setDesc('Where to store exported annotation images.')
			.addText((t) =>
				t
					.setPlaceholder('images/{{citekey}}')
					.setValue(fmt.imageOutputPathTemplate)
					.onChange(async (v) => {
						this.plugin.settings.exportFormats[index].imageOutputPathTemplate = v;
						await this.plugin.saveSettings();
					})
			);

		new Setting(el)
			.setName('Image base name template')
			.setDesc('Template for image file names.')
			.addText((t) =>
				t
					.setPlaceholder('{{citekey}}-{{page}}')
					.setValue(fmt.imageBaseNameTemplate)
					.onChange(async (v) => {
						this.plugin.settings.exportFormats[index].imageBaseNameTemplate = v;
						await this.plugin.saveSettings();
					})
			);

		new Setting(el)
			.setName('CSL style')
			.setDesc('Citation style for the bibliography field in template data (optional).')
			.addText((t) =>
				t
					.setPlaceholder('e.g. apa')
					.setValue(fmt.cslStyle ?? '')
					.onChange(async (v) => {
						this.plugin.settings.exportFormats[index].cslStyle = v;
						await this.plugin.saveSettings();
					})
			);
	}
}
