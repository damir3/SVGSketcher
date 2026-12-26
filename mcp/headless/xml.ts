import { Document as XmlDocument, DOMParser as XmlParser } from '@xmldom/xmldom';

/** How much text the entities of a file may add to it. */
const maxExpansion = 10_000_000;

/**
 * Puts the values of the entities that a file declares in place of their names, as a browser does:
 * drawings of Adobe Illustrator keep their namespaces in them.
 */
export function expandEntities(source: string): string {
	const [head, subset] = source.match(/<!DOCTYPE[^[>]*\[([\s\S]*?)\]\s*>/) ?? [];
	if (head === undefined || subset === undefined) return source;
	const values = new Map<string, string>();
	let added = 0;
	const expand = (text: string) =>
		text.replace(/&([\w:.-]+);/g, (reference, name: string) => {
			const value = values.get(name);
			if (value === undefined) return reference;
			added += value.length;
			if (added > maxExpansion) throw new Error('The entities of the file are too large.');
			return value;
		});
	for (const [, name, double, single] of subset.matchAll(/<!ENTITY\s+([\w:.-]+)\s+(?:"([^"]*)"|'([^']*)')\s*>/g)) {
		// The first declaration counts.
		if (!values.has(name)) values.set(name, expand(double ?? single));
	}
	const end = source.indexOf(head) + head.length;
	return source.slice(0, end) + expand(source.slice(end));
}

/** Gives what opens an SVG the part of a browser's DOMParser that it uses. */
export function provideDomParser(): void {
	// Both are asked for elements by a tag name alone; anything else is not found.
	Object.assign(XmlDocument.prototype, {
		querySelectorAll(this: XmlDocument, name: string) {
			return Array.from(this.getElementsByTagName(name));
		},
		querySelector(this: XmlDocument, name: string) {
			return this.getElementsByTagName(name)[0] ?? null;
		},
	});
	class StrictParser {
		parseFromString(source: string, type: string): XmlDocument {
			// A browser reads no file with a mistake in it, whereas this parser guesses what was meant.
			const onError = (_level: string, message: string) => {
				throw new Error(`Invalid SVG XML structure: ${message}`);
			};
			return new XmlParser({ onError }).parseFromString(expandEntities(source), type);
		}
	}
	Object.assign(globalThis, { DOMParser: StrictParser });
}
