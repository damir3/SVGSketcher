import type { TracePostprocessKernel } from './tracePostprocessTypes';
import type { CopyKernel } from './copyTypes';
import type { TransformKernel } from './transformTypes';
import type { InspectionKernel, ConstraintErrorKernel } from './inspectionTypes';
import type { DependencyKernel } from './dependencyTypes';
import type { ImageTraceKernel } from './imageTraceWasm';
import type { KernelSolve } from './solverTypes';
import type { SplineKernel } from './splineTypes';
import type { RegionKernel } from './regionTypes';
import type { EditingKernel } from './editingTypes';
import type { FilletKernel } from './filletTypes';
import type { ChamferKernel } from './chamferTypes';
import type { OffsetKernel } from './offsetTypes';
import type { CurveEvaluationKernel } from './curveTypes';
import type { GeometryQueryKernel } from './queryTypes';
import type { TopologyKernel } from './topologyTypes';
import type { ConstructionKernel } from './constructionTypes';
import type { TextGeometryKernel } from './textTypes';

/** Versioned, UI-independent boundary for migrated kernel operations. */
export const GEOMETRY_KERNEL_API_VERSION = 41;
export const KERNEL_CURVE_STRIDE = 9;
export const MAX_BEZIER_INTERSECTION_CANDIDATES = 17;
// The existing sampled conic algorithm can emit one candidate per interval, including coincident curves.
export const MAX_CONIC_INTERSECTION_CANDIDATES = 128;

export interface Point2 {
	x: number;
	y: number;
}

export type CubicBezier = readonly [Point2, Point2, Point2, Point2];

export type KernelCurve =
	| { type: 'segment'; p1: Point2; p2: Point2 }
	| { type: 'circle'; center: Point2; radius: number }
	| { type: 'ellipse'; center: Point2; majorAxisPoint: Point2; minorAxisPoint: Point2 }
	| { type: 'bezier'; points: CubicBezier };

export interface IntersectionPair {
	a: KernelCurve;
	b: KernelCurve;
}

export interface GeometryKernel {
	readonly backend: 'wasm';
	readonly apiVersion: typeof GEOMETRY_KERNEL_API_VERSION;
	/** Candidate points in world coordinates, one result per pair. Filter arc spans before deduplication. */
	intersectPairs(pairs: readonly IntersectionPair[]): Point2[][];
	solveSystem: KernelSolve;
	/** Leading x/y pairs project to [rank, dx, dy] triples. Remaining variables still participate. */
	pointMotions(
		values: Float64Array,
		native: Float64Array,
		fallback: Float64Array,
		equations: number,
		points: number
	): Float64Array;
	spline: SplineKernel;
	findRegions: RegionKernel;
	editing: EditingKernel;
	fillet: FilletKernel;
	chamfer: ChamferKernel;
	offset: OffsetKernel;
	queries: GeometryQueryKernel;
	curves: CurveEvaluationKernel;
	topology: TopologyKernel;
	textGeometry: TextGeometryKernel;
	construction: ConstructionKernel;
	dependency: DependencyKernel;
	inspectConstraints: InspectionKernel;
	constraintErrors: ConstraintErrorKernel;
	transform: TransformKernel;
	copies: CopyKernel;
	traceImage: ImageTraceKernel;
	tracePostprocess: TracePostprocessKernel;
}
