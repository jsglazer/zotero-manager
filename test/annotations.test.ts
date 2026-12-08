import { describe, it, expect } from 'vitest';
import { concatAnnotations, getColorCategory, getLocalURI } from '../src/zotero/annotations';

describe('getColorCategory', () => {
	// Zotero's eight built-in annotation colors
	it.each([
		['#ffd400', 'Yellow'],
		['#ff6666', 'Red'],
		['#5fb236', 'Green'],
		['#2ea8e5', 'Blue'],
		['#a28ae5', 'Purple'],
		['#e56eee', 'Magenta'],
		['#f19837', 'Orange'],
		['#aaaaaa', 'Gray'],
		['#000', 'Black'],
		['#fff', 'White'],
	])('%s is %s', (hex, name) => {
		expect(getColorCategory(hex)).toBe(name);
	});
});

describe('concatAnnotations', () => {
	it('merges "+" annotations into the previous one', () => {
		const merged = concatAnnotations([
			{ annotatedText: 'one', comment: 'c1' },
			{ annotatedText: 'two', comment: '+ c2' },
			{ annotatedText: 'three' },
		]);
		expect(merged).toEqual([
			{ annotatedText: 'one...two', comment: 'c1...c2' },
			{ annotatedText: 'three' },
		]);
	});

	it('keeps a leading "+" annotation, without the marker', () => {
		expect(concatAnnotations([{ annotatedText: 'a', comment: '+ b' }])).toEqual([
			{ annotatedText: 'a', comment: 'b' },
		]);
	});
});

describe('getLocalURI', () => {
	it('links to the user library', () => {
		expect(getLocalURI('select', 'http://zotero.org/users/1/items/ABC')).toBe(
			'zotero://select/library/items/ABC',
		);
	});

	it('keeps the group in group links and leaves out empty parameters', () => {
		const uri = 'http://zotero.org/groups/9/items/ABC';
		expect(getLocalURI('open-pdf', uri, { page: '3', annotation: undefined })).toBe(
			'zotero://open-pdf/groups/9/items/ABC?page=3',
		);
		expect(getLocalURI('open-pdf', uri, { page: undefined })).toBe(
			'zotero://open-pdf/groups/9/items/ABC',
		);
	});
});
