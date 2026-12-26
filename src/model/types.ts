import type { IConstraint } from '../solver/types';
export * from './primitives';
export * from './lineTypes';
import type {
	SketchPoint,
	SketchLine,
	SketchCircle,
	SketchArc,
	SketchEllipse,
	SketchEllipticalArc,
	SketchSpline,
	SketchText,
} from './primitives';

export type SketchEntity =
	| { type: 'point'; entity: SketchPoint }
	| { type: 'line'; entity: SketchLine }
	| { type: 'circle'; entity: SketchCircle }
	| { type: 'arc'; entity: SketchArc }
	| { type: 'ellipse'; entity: SketchEllipse }
	| { type: 'elliptical_arc'; entity: SketchEllipticalArc }
	| { type: 'spline'; entity: SketchSpline }
	| { type: 'text'; entity: SketchText }
	| { type: 'constraint'; entity: IConstraint };

export interface SelectionState {
	pointIds: Set<string>;
	lineIds: Set<string>;
	circleIds: Set<string>;
	arcIds: Set<string>;
	ellipseIds: Set<string>;
	ellipticalArcIds: Set<string>;
	splineIds: Set<string>;
	textIds: Set<string>;
	constraintIds: Set<string>;
}

/** Camera saved with a sketch. The pan is in pixels of a canvas of the given size. */
export interface ViewportState {
	panX: number;
	panY: number;
	zoom: number;
	/** Missing in files saved by older versions. */
	width?: number;
	height?: number;
}
