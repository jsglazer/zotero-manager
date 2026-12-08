// Minimal runtime stub of the `obsidian` module for Vitest (from ~/Dev/devkit).
// Obsidian is provided by the app at runtime and has no usable Node build, so
// plugin modules that `extend Plugin` / `PluginSettingTab` etc. can't be imported
// in tests without this. It only needs to satisfy module evaluation — class
// declarations and the handful of functions called at import time. Extend as a
// given plugin's tested code requires.
/* eslint-disable @typescript-eslint/no-explicit-any */

export class Plugin {
	commands = new Map<string, string>();
	data: any = null;
	saved: any = undefined;
	constructor(public app: any) {}
	addCommand(command: { id: string; name: string }) {
		this.commands.set(command.id, command.name);
	}
	removeCommand(id: string) {
		this.commands.delete(id);
	}
	loadData() {
		return Promise.resolve(this.data);
	}
	saveData(data: any) {
		this.saved = structuredClone(data);
		return Promise.resolve();
	}
}
export class PluginSettingTab {}
export class ItemView {}
export class FileView {}
export class Modal {
	contentEl = { createEl: () => undefined, empty: () => undefined };
	constructor(public app: any) {}
	open() {
		(this as any).onOpen?.();
	}
	close() {
		(this as any).onClose?.();
	}
}
export class SuggestModal {}
export class FuzzySuggestModal {}
export class Component {}
export class Menu {}
export class MenuItem {}
export class TFile {}
export class TFolder {}
export class TAbstractFile {}
export class WorkspaceLeaf {}
export class MarkdownView {}
export class Editor {}
export class SecretComponent {}
export class EditorSuggest {}
export class AbstractInputSuggest {}
export class Notice {
	static messages: string[] = [];
	constructor(message?: string | DocumentFragment, _timeout?: number) {
		Notice.messages.push(String(message));
	}
}

// Tests replace these with vi.fn() implementations through `obsidianMocks`.
export const obsidianMocks = {
	request: (_options: any): Promise<string> => Promise.reject(new Error('request not stubbed')),
};
export function request(options: any): Promise<string> {
	return obsidianMocks.request(options);
}
export function htmlToMarkdown(html: string): string {
	return html.replace(/<[^>]+>/g, '');
}

export class Setting {
	setName() {
		return this;
	}
	setDesc() {
		return this;
	}
	setHeading() {
		return this;
	}
	setClass() {
		return this;
	}
	addText() {
		return this;
	}
	addTextArea() {
		return this;
	}
	addButton() {
		return this;
	}
	addToggle() {
		return this;
	}
	addDropdown() {
		return this;
	}
	addColorPicker() {
		return this;
	}
}

export function debounce<T extends (...args: any[]) => any>(fn: T): T {
	return fn;
}
export function setIcon(): void {}
export function normalizePath(path: string): string {
	return (
		path
			.replace(/\\/g, '/')
			.replace(/\/+/g, '/')
			.replace(/^\/+|\/+$/g, '') || '/'
	);
}
export function addIcon(): void {}
export function setTooltip(): void {}

// Enough of moment() for date-only strings and timestamps.
export function moment(value?: any) {
	const date = value === undefined ? new Date() : new Date(value);
	return {
		valueOf: () => date.valueOf(),
		toISOString: () => date.toISOString(),
		format: () => date.toISOString().slice(0, 10),
	};
}
moment.isMoment = (value: any) => typeof value?.toISOString === 'function';
