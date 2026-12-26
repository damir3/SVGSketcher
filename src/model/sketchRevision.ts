import type { SketchDocument } from './sketch';

/** Solving again, as Undo does, may move a point by less than this. It is no change. */
const precision = 1e4;

/** Tells one content of a sketch from another, and whether it was saved. Selection and view do not count. */
export class SketchRevision {
	private readonly sketch: SketchDocument;
	private readonly session = Math.random().toString(36).slice(2, 8);
	private count = 1;
	private seen: string;
	private saved: string;

	constructor(sketch: SketchDocument) {
		this.sketch = sketch;
		this.seen = this.saved = this.content();
	}

	/** The same as long as the content is; never the same in two tabs or after a reload. */
	get version(): string {
		this.refresh();
		return `${this.session}-${this.count}`;
	}

	get unsavedChanges(): boolean {
		this.refresh();
		return this.seen !== this.saved;
	}

	/** The sketch is in a file as it is now. */
	markSaved(): void {
		this.refresh();
		this.saved = this.seen;
	}

	private refresh(): void {
		// What is half drawn may still be taken back.
		if (this.sketch.isInTransaction()) return;
		const content = this.content();
		if (content === this.seen) return;
		this.seen = content;
		this.count++;
	}

	private content(): string {
		const { idCounter: _, ...content } = this.sketch.takeSnapshot();
		return JSON.stringify(content, (_key, value) =>
			typeof value === 'number' ? Math.round(value * precision) / precision : value
		);
	}
}
