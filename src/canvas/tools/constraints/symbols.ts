import type { Vec2 } from '../../../math/vector';
import {
	isDatumLetter,
	readDatums,
	SURFACE_FINISHES,
	type SurfaceFinish,
	surfaceFinishes,
	TOLERANCE_KINDS,
	TOLERANCE_MODIFIERS,
	type ToleranceKind,
	toleranceKinds,
	type ToleranceModifier,
	toleranceModifiers,
} from '../../../model/drawingSymbols';
import { createDatum, createSurfaceFinish, createTolerance, nextDatumLetter } from '../../../model/notes';
import type { SketchDocument } from '../../../model/sketch';
import type {
	DatumFeatureConstraint,
	GeometricToleranceConstraint,
	SurfaceFinishConstraint,
} from '../../../solver/constraints';
import { NoteTool } from './note';

export class SurfaceFinishTool extends NoteTool<SurfaceFinishConstraint, 'text' | 'finish'> {
	readonly id = 'surface_finish' as const;
	protected readonly hint = 'Click to place the symbol. Near the curve it stands on it.';

	constructor() {
		super([
			{ id: 'text', label: 'Text', type: 'text', placeholder: 'Ra 3.2' },
			{
				id: 'finish',
				label: 'Process',
				type: 'select',
				defaultValue: 'machined',
				options: surfaceFinishes.map(value => ({ value, label: SURFACE_FINISHES[value] })),
			},
		]);
	}

	protected create(sketch: SketchDocument, targetId: string, touch: Vec2, id?: string) {
		return createSurfaceFinish(sketch, targetId, { text: 'Ra' }, { touch }, id);
	}

	/** Most surfaces of a part are alike, so the last values stay. */
	protected getDefaults() {
		return {};
	}

	protected fill(note: SurfaceFinishConstraint): void {
		note.text = this.popup.getStringValue('text').trim();
		note.finish = this.popup.getStringValue('finish') as SurfaceFinish;
	}

	protected check() {
		return null;
	}

	protected override place(note: SurfaceFinishConstraint, preview: SurfaceFinishConstraint): void {
		super.place(note, preview);
		if (preview.standsOn) note.standsOn = preview.standsOn;
	}
}

export class GeometricToleranceTool extends NoteTool<
	GeometricToleranceConstraint,
	'kind' | 'tolerance' | 'diameter' | 'modifier' | 'datums'
> {
	readonly id = 'geometric_tolerance' as const;
	protected readonly hint = 'Click to place the frame';

	constructor() {
		super([
			{ id: 'tolerance', label: 'Value', type: 'text', placeholder: '0.05' },
			{
				id: 'kind',
				label: 'Kind',
				type: 'select',
				defaultValue: 'position',
				options: toleranceKinds.map(value => ({ value, label: TOLERANCE_KINDS[value] })),
			},
			{ id: 'datums', label: 'Datums', type: 'text', placeholder: 'A B' },
			{
				id: 'modifier',
				label: 'Modifier',
				type: 'select',
				defaultValue: 'none',
				options: toleranceModifiers.map(value => ({ value, label: TOLERANCE_MODIFIERS[value] })),
			},
			{ id: 'diameter', label: 'Round zone (Ø)', type: 'checkbox' },
		]);
	}

	protected create(sketch: SketchDocument, targetId: string, touch: Vec2, id?: string) {
		return createTolerance(sketch, targetId, { kind: 'position', tolerance: '0' }, { touch }, id);
	}

	protected getDefaults() {
		return { tolerance: '', datums: '' };
	}

	protected fill(note: GeometricToleranceConstraint): void {
		note.kind = this.popup.getStringValue('kind') as ToleranceKind;
		note.tolerance = this.popup.getStringValue('tolerance').trim() || '0';
		note.diameter = this.popup.getBooleanValue('diameter');
		note.modifier = this.popup.getStringValue('modifier') as ToleranceModifier;
		note.datums = readDatums(this.popup.getStringValue('datums')) ?? [];
	}

	protected check() {
		if (!this.popup.getStringValue('tolerance').trim())
			return { field: 'tolerance' as const, message: 'Write the value' };
		if (!readDatums(this.popup.getStringValue('datums')))
			return { field: 'datums' as const, message: 'Up to three letters' };
		return null;
	}
}

export class DatumFeatureTool extends NoteTool<DatumFeatureConstraint, 'letter'> {
	readonly id = 'datum_feature' as const;
	protected readonly hint = 'Click to place the letter';

	constructor() {
		super([{ id: 'letter', label: 'Letter', type: 'text', placeholder: 'A' }]);
	}

	private get letter(): string {
		return this.popup.getStringValue('letter').trim().toUpperCase();
	}

	protected create(sketch: SketchDocument, targetId: string, touch: Vec2, id?: string) {
		return createDatum(sketch, targetId, nextDatumLetter(sketch), { touch }, id);
	}

	protected getDefaults(sketch: SketchDocument) {
		return { letter: nextDatumLetter(sketch) };
	}

	protected fill(note: DatumFeatureConstraint): void {
		if (this.check() === null) note.letter = this.letter;
	}

	protected check() {
		return isDatumLetter(this.letter) ? null : { field: 'letter' as const, message: 'One or two letters' };
	}
}
