// Citation and export formats each back one Obsidian command. The command ID comes
// from the format's stable `id`, so renaming a format keeps its hotkeys.

export function newFormatId(): string {
	return crypto.randomUUID().slice(0, 8);
}

// Gives every format a unique ID. Formats saved before IDs existed take their
// current name, which reproduces the command ID their hotkeys are bound to.
// Returns true if anything changed and needs saving.
export function ensureFormatIds(formats: Array<{ id: string; name: string }>): boolean {
	const used = new Set<string>();
	let changed = false;
	for (const format of formats) {
		let id = format.id || format.name;
		while (!id || used.has(id)) id = newFormatId();
		used.add(id);
		if (format.id !== id) {
			format.id = id;
			changed = true;
		}
	}
	return changed;
}
