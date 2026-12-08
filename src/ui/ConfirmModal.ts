import { App, Modal, Setting } from 'obsidian';

class ConfirmModal extends Modal {
	constructor(
		app: App,
		private message: string,
		private resolve: (confirmed: boolean) => void,
	) {
		super(app);
	}

	onOpen() {
		this.contentEl.createEl('p', { text: this.message });
		new Setting(this.contentEl)
			.addButton((btn) =>
				btn
					.setButtonText('Overwrite')
					.setCta()
					.onClick(() => {
						this.resolve(true);
						this.close();
					}),
			)
			.addButton((btn) => btn.setButtonText('Cancel').onClick(() => this.close()));
	}

	onClose() {
		this.contentEl.empty();
		// Cancel, Escape and clicking outside; does nothing after Overwrite
		this.resolve(false);
	}
}

export function confirmOverwrite(app: App, message: string): Promise<boolean> {
	return new Promise((resolve) => new ConfirmModal(app, message, resolve).open());
}
