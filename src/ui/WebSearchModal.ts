// Item picker used in Web API mode, where Zotero's own picker is unavailable.
import { App, Notice, SuggestModal } from 'obsidian';
import { WebAPIConfig } from '../types';
import { WebAPIItem, searchItems } from '../zotero/webAPI';

const DEBOUNCE_MS = 300;

class WebSearchModal extends SuggestModal<WebAPIItem> {
	private results: WebAPIItem[] = [];

	constructor(
		app: App,
		private web: WebAPIConfig,
		private resolve: (item: WebAPIItem | null) => void,
	) {
		super(app);
		this.setPlaceholder('Search your Zotero library online…');
	}

	async getSuggestions(query: string): Promise<WebAPIItem[]> {
		if (query) await new Promise((r) => window.setTimeout(r, DEBOUNCE_MS));
		if (query !== this.inputEl.value) return this.results;
		try {
			const found = await searchItems(query.trim(), this.web);
			// A slow response must not replace the results of a newer query
			if (query === this.inputEl.value) this.results = found;
		} catch (e) {
			console.error(e);
			new Notice(`Zotero Web API search failed: ${(e as Error).message}`, 10000);
		}
		return this.results;
	}

	renderSuggestion(item: WebAPIItem, el: HTMLElement) {
		const creators = item.data.creators?.map((c) => c.lastName ?? c.name).join(', ');
		el.createEl('div', {
			text: item.data.title || item.key,
			cls: 'zotero-manager-search-result-title',
		});
		el.createEl('div', {
			text: [creators, item.data.date].filter(Boolean).join(' · '),
			cls: 'zotero-manager-search-result-meta',
		});
	}

	onChooseSuggestion(item: WebAPIItem) {
		this.resolve(item);
	}

	onClose() {
		super.onClose();
		// Obsidian closes the modal before it reports the choice
		window.setTimeout(() => this.resolve(null), 0);
	}
}

export function pickWebItem(app: App, web: WebAPIConfig): Promise<WebAPIItem | null> {
	return new Promise((resolve) => new WebSearchModal(app, web, resolve).open());
}
