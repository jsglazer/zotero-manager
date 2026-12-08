import nunjucks from 'nunjucks';
import { moment } from '../moment';

// ── Persist blocks ────────────────────────────────────────────────────────────
// {% persist "key" %}default{% endpersist %} renders as
//
//   %%{persist "key"}%%
//   default
//   %%{endpersist}%%
//
// On re-export the text between the markers replaces the default.

interface PersistBlock {
	key: string;
	content: string;
}

function findPersistBlocks(text: string): PersistBlock[] {
	const re = /%%\{persist "([^"]+)"\}%%(?:\r?\n)?([\s\S]*?)(?:\r?\n)?%%\{endpersist\}%%/g;
	return Array.from(text.matchAll(re), (m) => ({ key: m[1], content: m[2] }));
}

export function hasPersist(rendered: string): boolean {
	return /%%\{persist "[^"]+"\}%%/.test(rendered);
}

// Adds the persisted text of an existing note to the template data.
export function withPersisted<T extends object>(
	data: T,
	existingContent: string,
): T & { _persisted: Record<string, string> } {
	const persisted = Object.create(null) as Record<string, string>;
	for (const { key, content } of findPersistBlocks(existingContent)) persisted[key] = content;
	return { ...data, _persisted: persisted };
}

// Whether replacing `existing` with `rendered` keeps the user's text: the note has
// persist blocks with intact markers, and each one's text is in the new version.
// False when a marker was deleted, a key was reused, or the template dropped a block.
export function keepsPersistedText(existing: string, rendered: string): boolean {
	const blocks = findPersistBlocks(existing);
	const starts = existing.match(/%%\{persist "[^"]+"\}%%/g)?.length ?? 0;
	const ends = existing.match(/%%\{endpersist\}%%/g)?.length ?? 0;
	if (!blocks.length || starts !== blocks.length || ends !== blocks.length) return false;

	const kept = findPersistBlocks(rendered);
	return blocks.every(
		(b) => !b.content.trim() || kept.some((k) => k.key === b.key && k.content === b.content),
	);
}

// The parts of nunjucks' untyped parser API that the tag uses.
interface NunjucksParser {
	nextToken(): { value: string };
	parseSignature(tolerant: null, noParens: boolean): unknown;
	advanceAfterBlockEnd(name?: string): void;
	parseUntilBlocks(...names: string[]): unknown;
}
interface NunjucksNodes {
	CallExtension: new (ext: object, method: string, args: unknown, body: unknown[]) => unknown;
}

class PersistTag implements nunjucks.Extension {
	tags = ['persist'];

	parse(parser: NunjucksParser, nodes: NunjucksNodes): unknown {
		const token = parser.nextToken();
		const args = parser.parseSignature(null, true);
		parser.advanceAfterBlockEnd(token.value);
		const body = parser.parseUntilBlocks('endpersist');
		parser.advanceAfterBlockEnd();
		return new nodes.CallExtension(this, 'run', args, [body]);
	}

	run(
		context: { ctx: { _persisted?: Record<string, string> } },
		rawKey: unknown,
		body: () => string,
	): string {
		if (typeof body !== 'function' || (typeof rawKey !== 'string' && typeof rawKey !== 'number')) {
			throw new Error('persist needs one key, e.g. {% persist "my-notes" %}');
		}
		// The key sits inside quotes on one line in the marker
		const key = String(rawKey).replace(/["\r\n]/g, "'");
		if (!key) throw new Error('persist needs a non-empty key');
		const persisted = context.ctx._persisted;
		const content =
			persisted?.[key] ??
			body()
				.replace(/^[ \t]*\r?\n/, '')
				.replace(/\r?\n[ \t]*$/, '');
		return `%%{persist "${key}"}%%\n${content}\n%%{endpersist}%%`;
	}
}

// ── Nunjucks environment ──────────────────────────────────────────────────────

class StringLoader extends nunjucks.Loader {
	getSource(name: string) {
		return { src: name, path: name, noCache: true };
	}
}

const env = new nunjucks.Environment(new StringLoader(), { autoescape: false });
env.addExtension('persist', new PersistTag());

// date filter: {{ date | format("YYYY-MM-DD") }}
env.addFilter('format', (val: any, fmt: string) => {
	if (!val) return '';
	return moment.isMoment(val) ? val.format(fmt) : moment(val).format(fmt);
});

// join filter override to handle arrays of objects
env.addFilter('join', (arr: any[], sep = ', ', attr?: string) => {
	if (!Array.isArray(arr)) return arr;
	const vals = attr ? arr.map((a) => a[attr]) : arr;
	return vals.join(sep);
});

// lower / upper
env.addFilter('lower', (s: string) => (s ?? '').toLowerCase());
env.addFilter('upper', (s: string) => (s ?? '').toUpperCase());

// replace
env.addFilter('replace', (s: string, from: string, to: string) => (s ?? '').split(from).join(to));

// truncate
env.addFilter('truncate', (s: string, n: number) => (s && s.length > n ? s.slice(0, n) + '…' : s));

export async function renderTemplate(
	_templatePath: string,
	templateStr: string,
	data: Record<string, any>,
): Promise<string> {
	return new Promise((resolve, reject) => {
		env.renderString(templateStr, data, (err, result) => {
			if (err) reject(err);
			else resolve(result ?? '');
		});
	});
}
