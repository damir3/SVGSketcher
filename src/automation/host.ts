import type { SvgExportDimensions } from '../model/io/svgIO';
import type { ViewportState } from '../model/types';
import type { SketchDocument } from '../model/sketch';
import type { SketchRevision } from '../model/sketchRevision';
import type { Screenshot, ScreenshotOptions } from './protocol';

/** What the commands need of the application. It keeps them free of the page, so that tests can run them. */
export interface AutomationHost {
	readonly sketch: SketchDocument;
	readonly revision: SketchRevision;
	/** The name of the sketch, as the header shows it. */
	name(): string;
	/** Why the sketch cannot be changed now, in a sentence for the agent. */
	busy(): string | undefined;
	tabVisible?(): boolean;
	/** An edit was made. `first` is when there was nothing before, so that it may be out of view. */
	changed(label: string, first: boolean): void;
	/** One step of Undo or Redo. */
	restore(direction: 'undo' | 'redo'): boolean;
	newSketch(): void;
	/** Puts the contents of a file in place of the sketch. Gives what the user should know of it, or why it failed. */
	openFile(name: string, content: string): { error?: string; notes: string[] };
	/** Asks the user whether unsaved changes may be lost. Left out where there is nobody to ask: they are kept then. */
	confirmReplace?(question: string): Promise<boolean>;
	viewportState(): ViewportState | undefined;
	/** Only a page can measure the texts of dimensions and draw pictures, so these are left out without one. */
	exportDimensions?(strokeWidth?: number): SvgExportDimensions | undefined;
	screenshot?(options: ScreenshotOptions): Promise<Screenshot>;
}
