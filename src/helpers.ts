import { App } from 'obsidian';
import { copyFileSync, existsSync, mkdirSync } from 'fs';
import path from 'path';

export function getVaultRoot(app: App): string {
	return (app.vault.adapter as unknown as { getBasePath(): string }).getBasePath();
}

export function padNumber(n: number): string {
	return n < 10 ? `0${n}` : `${n}`;
}

// Absolute path of `relativePath` inside the vault. Throws if it would land
// outside, so callers can hand the result to Node's fs functions.
export function resolveInVault(vaultRoot: string, relativePath: string): string {
	const root = path.resolve(vaultRoot);
	const resolved = path.resolve(root, relativePath);
	if (resolved !== root && !resolved.startsWith(root + path.sep)) {
		throw new Error(`Path is outside the vault: ${relativePath}`);
	}
	return resolved;
}

// Copies a Zotero annotation image into the vault. Zotero's cache names images
// after the annotation key, so that file is preferred over the reported path.
export function copyAnnotationImage(
	vaultRoot: string,
	sourcePath: string,
	annotationKey: string | undefined,
	destination: string,
): boolean {
	try {
		const target = resolveInVault(vaultRoot, destination);
		mkdirSync(path.dirname(target), { recursive: true });
		const { dir, ext } = path.parse(sourcePath);
		const keyed = path.join(dir, `${annotationKey}${ext}`);
		copyFileSync(existsSync(keyed) ? keyed : sourcePath, target);
		return true;
	} catch (e) {
		console.error('zotero-manager: could not copy annotation image', e);
		return false;
	}
}

// Bring the Obsidian window back to front after CAYW opens Zotero.
// Uses Electron's remote API when available; falls back to window.focus().
export function focusObsidian(): void {
	try {
		const remote = (window as any).require?.('electron')?.remote;
		if (remote) {
			const win = remote.getCurrentWindow();
			win?.show();
			win?.focus();
			return;
		}
	} catch {
		/* not in Electron or remote disabled */
	}
	window.focus();
}
