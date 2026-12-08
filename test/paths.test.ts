import { mkdtempSync, existsSync, rmSync, writeFileSync, mkdirSync } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { copyAnnotationImage, resolveInVault } from '../src/helpers';
import { sanitizeFilePath } from '../src/export/template.helpers';

describe('sanitizeFilePath', () => {
	it.each([
		['Literature/smith2020.md', 'Literature/smith2020.md'],
		['My Notes/A title: subtitle?.md', 'My Notes/A title - subtitle.md'],
		['images/../../../etc', 'images/etc'],
		['/etc/passwd', 'etc/passwd'],
		['//a//b.md', 'a/b.md'],
		['a/./b.md', 'a/b.md'],
		['images\\..\\..\\x', 'images/x'],
		// Removing the illegal character leaves `..`
		['..?/..*/x.md', 'x.md'],
		['a/..', 'a'],
		['..', ''],
		['/', ''],
		['', ''],
	])('%j → %j', (input, expected) => {
		expect(sanitizeFilePath(input)).toBe(expected);
	});
});

describe('resolveInVault', () => {
	it('resolves paths inside the vault', () => {
		expect(resolveInVault('/Vault', 'images/a')).toBe(path.resolve('/Vault/images/a'));
		expect(resolveInVault('/Vault', '')).toBe(path.resolve('/Vault'));
	});

	it.each(['../x', 'a/../../x', '/etc', '/Vault-other/x'])('rejects %s', (p) => {
		expect(() => resolveInVault('/Vault', p)).toThrow('outside the vault');
	});
});

describe('copyAnnotationImage', () => {
	let dir: string;
	beforeEach(() => {
		dir = mkdtempSync(path.join(os.tmpdir(), 'zm-'));
		mkdirSync(path.join(dir, 'vault'));
		writeFileSync(path.join(dir, 'src.png'), 'png');
	});
	afterEach(() => rmSync(dir, { recursive: true }));

	it('creates folders and copies inside the vault', () => {
		const vault = path.join(dir, 'vault');
		expect(copyAnnotationImage(vault, path.join(dir, 'src.png'), 'KEY', 'a/b/c.png')).toBe(true);
		expect(existsSync(path.join(vault, 'a/b/c.png'))).toBe(true);
	});

	it('writes nothing outside the vault', () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const vault = path.join(dir, 'vault');
		expect(copyAnnotationImage(vault, path.join(dir, 'src.png'), 'KEY', '../out/c.png')).toBe(
			false,
		);
		expect(existsSync(path.join(dir, 'out'))).toBe(false);
		error.mockRestore();
	});
});
