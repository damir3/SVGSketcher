import { SketchDocument } from '../model/sketch';
import { isFrameConstraint } from '../model/textFrames';
import {
	addCenterMarks,
	drawCenterline,
	drawDatum,
	drawLeader,
	drawSurfaceFinish,
	drawTolerance,
	labelDimension,
	setHatching,
	setText,
} from './annotations';
import { CenterLinesConstraint } from '../solver/constraints';
import { arrangeDimensions, dimensionPlacement, placeDimension } from './dimensionLayout';
import type { AutomationHost } from './host';
import { type LoadedImages, placeImage, setImage } from './images';
import { AgentError, type AgentCommands, type LineTypeName, type SketchEdit, type SketchOperation } from './protocol';
import { settleDetails } from '../model/detailViews';
import { settleHatches } from '../model/hatching';
import { setDetail, setSheet, sheetReport } from './sheet';
import { SketchBuilder } from './sketchBuilder';
import { isModifyOperation, modify } from './sketchModify';
import {
	boundsReport,
	degreesOfFreedom,
	imageReport,
	isDrawnCurve,
	ownConstraints,
	place,
	regionsReport,
	round,
	solverState,
} from './sketchReport';

/** Refuses a change while the user is in the middle of something. */
export function checkFree(host: Pick<AutomationHost, 'busy'>, signal?: AbortSignal): void {
	if (signal?.aborted) throw new AgentError('failed', 'Cancelled. Nothing was changed.');
	const reason = host.busy();
	if (reason) throw new AgentError('busy', `${reason} Nothing was changed.`);
}

/** Everything an agent knows by an ID: what it is, and where. */
function contents(sketch: SketchDocument): Map<string, { type: string; shape: string }> {
	const found = new Map<string, { type: string; shape: string }>();
	for (const curve of sketch.getCurvePrimitives()) {
		if (!isDrawnCurve(sketch, curve)) continue;
		const places = curve.getPointIds(sketch).map(id => place(sketch.getPoint(id)!));
		const radius = 'radius' in curve ? round(Number(curve.radius)) : undefined;
		found.set(curve.id, { type: curve.type, shape: JSON.stringify([places, radius]) });
	}
	for (const constraint of sketch.constraints.values()) {
		if (
			ownConstraints.has(constraint.type) ||
			sketch.isSplineInternalConstraint(constraint) ||
			isFrameConstraint(sketch, constraint)
		)
			continue;
		const shape =
			constraint instanceof CenterLinesConstraint
				? JSON.stringify(constraint.getStrokes(sketch).map(stroke => stroke.map(place)))
				: dimensionPlacement(constraint);
		found.set(constraint.id, { type: constraint.type, shape });
	}
	for (const text of sketch.texts.values()) {
		const corners = text.getRectangleCorners(sketch)?.map(place);
		found.set(text.id, { type: 'text', shape: JSON.stringify(corners ?? text.targetPrimitiveId) });
	}
	for (const image of sketch.images.values()) {
		const { x, y, width, height, angle } = image;
		found.set(image.id, { type: 'image', shape: JSON.stringify([x, y, width, height, angle].map(round)) });
	}
	return found;
}

function changes(before: SketchDocument, after: SketchDocument) {
	const [old, now] = [contents(before), contents(after)];
	const created = [...now].filter(([id]) => !old.has(id)).map(([id, { type }]) => ({ id, type }));
	const removed = [...old.keys()].filter(id => !now.has(id));
	const moved = [...now].filter(([id, { shape }]) => old.has(id) && old.get(id)!.shape !== shape).map(([id]) => id);
	return {
		...(created.length ? { created } : {}),
		...(removed.length ? { removed } : {}),
		...(moved.length ? { moved } : {}),
	};
}

/** Images that are new, or not as they were. */
function changedImages(before: SketchDocument, after: SketchDocument) {
	const images = [...after.images.values()].filter(
		image => JSON.stringify(image) !== JSON.stringify(before.images.get(image.id))
	);
	return images.length ? { images: images.map(imageReport) } : {};
}

function setLineType(sketch: SketchDocument, id: string, type: LineTypeName): void {
	const curve = sketch.getPrimitive(id);
	if (!curve || curve.type === 'point' || !sketch.hasOwnPrimitive(id)) throw new Error(`There is no curve ${id}.`);
	const allowed: LineTypeName[] =
		curve.type === 'line'
			? ['solid', 'construction', 'centerline', 'hidden', 'phantom', 'cutting_plane']
			: curve.type === 'circle' || curve.type === 'arc'
				? ['solid', 'construction', 'centerline', 'hidden', 'phantom']
				: ['solid', 'construction'];
	if (!allowed.includes(type)) throw new Error(`${id} (${curve.type}) can be ${allowed.join(', ')}, not ${type}.`);
	sketch.setLineType(id, type);
}

/** Constraints that a new size of something must leave as they are. */
function heldConstraints(sketch: SketchDocument): Map<string, boolean> {
	return new Map([...sketch.constraints.values()].map(({ id, isReference }) => [id, isReference === true]));
}

function checkHeld(sketch: SketchDocument, before: Map<string, boolean>): void {
	for (const [id, wasReference] of before) {
		const now = sketch.constraints.get(id);
		if (!now || (now.isReference === true) !== wasReference)
			throw new Error(`${id} cannot be kept with these sizes. Change or remove it first.`);
	}
}

function apply(
	sketch: SketchDocument,
	builder: SketchBuilder,
	operation: SketchOperation,
	pictures: LoadedImages,
	note: (text: string) => void
): void {
	const done = ({ success, error }: { success: boolean; error?: string }) => {
		if (!success) throw new Error(error ?? 'The parameters do not allow it.');
	};
	const parameter = (name: string) => {
		const found = sketch.getParameter(name);
		if (!found) throw new Error(`There is no parameter "${name}".`);
		return found;
	};
	if (isModifyOperation(operation)) {
		modify(sketch, builder, operation);
		builder.checkSolved();
		return;
	}
	switch (operation.op) {
		case 'draw':
			builder.run(operation.geometry ?? [], operation.constraints ?? []);
			break;
		case 'set_dimension':
			builder.setDimension(operation.id, operation.expression);
			break;
		case 'place_dimension':
			placeDimension(sketch, builder.labelled(operation.id), operation.at);
			break;
		case 'arrange_dimensions':
			arrangeDimensions(
				sketch,
				operation.ids?.map(id => builder.labelled(id))
			);
			break;
		case 'set_sheet':
			setSheet(sketch, operation);
			break;
		case 'set_detail':
			setDetail(sketch, operation);
			break;
		case 'add_surface_finish':
			drawSurfaceFinish(sketch, builder, operation);
			break;
		case 'add_tolerance':
			drawTolerance(sketch, builder, operation);
			break;
		case 'add_datum':
			drawDatum(sketch, builder, operation);
			break;
		case 'set_hatching':
			setHatching(sketch, operation);
			break;
		case 'label_dimension':
			labelDimension(sketch, builder, operation);
			break;
		case 'add_leader':
			drawLeader(sketch, builder, operation);
			break;
		case 'add_center_marks':
			addCenterMarks(sketch, builder, operation);
			break;
		case 'add_centerline':
			drawCenterline(sketch, builder, operation);
			break;
		case 'set_text':
			setText(sketch, builder, operation);
			break;
		case 'place_image':
		case 'set_image': {
			const loaded = pictures.get(operation);
			const said =
				operation.op === 'place_image' ? placeImage(sketch, operation, loaded!) : setImage(sketch, operation, loaded);
			if (said) note(said);
			break;
		}
		case 'rename':
			builder.rename(operation.id, operation.to);
			break;
		case 'remove':
			builder.removeAll(operation.ids);
			break;
		case 'set_line_type':
			for (const id of builder.idsOf(operation.ids)) setLineType(sketch, id, operation.type);
			break;
		case 'set_parameter': {
			const { name, expression, comment } = operation;
			const held = heldConstraints(sketch);
			if (sketch.getParameter(name)) {
				const old = parameter(name);
				done(sketch.updateParameter(name, name, String(expression ?? old.expression), comment ?? old.comment));
			} else {
				if (expression === undefined)
					throw new Error(`There is no parameter "${name}". A new one needs an expression.`);
				done(sketch.addParameter(name, String(expression), comment));
			}
			checkHeld(sketch, held);
			break;
		}
		case 'rename_parameter': {
			const { expression, comment } = parameter(operation.name);
			done(sketch.updateParameter(operation.name, operation.to, expression, comment));
			break;
		}
		case 'delete_parameter':
			parameter(operation.name);
			done(sketch.deleteParameter(operation.name));
			break;
	}
	builder.checkSolved();
}

/** Makes the operations in a copy of the sketch. Only when all of them hold does the sketch get them, as one step. */
type EditResult = AgentCommands['edit']['result'];

export function editSketch(
	host: AutomationHost,
	edit: SketchEdit,
	signal?: AbortSignal,
	pictures: LoadedImages = new Map()
): EditResult | Promise<EditResult> {
	const { expectedVersion, label, operations, dryRun, picture } = edit;
	const { sketch, revision } = host;
	checkFree(host, signal);
	if (picture && !host.screenshot) throw new AgentError('unavailable', 'There are no pictures without a browser.');
	const { version } = revision;
	if (version !== expectedVersion) {
		throw new AgentError(
			'version_conflict',
			'The sketch changed since you read it. Nothing was changed. Read what you need again and retry with the new version.',
			{ version }
		);
	}
	const draft = new SketchDocument();
	draft.restoreSnapshot(sketch.takeSnapshot());
	const builder = new SketchBuilder(draft);
	const imageNotes: string[] = [];
	operations.forEach((operation, index) => {
		try {
			settleHatches(draft);
			settleDetails(draft);
			apply(draft, builder, operation, pictures, text => imageNotes.push(text));
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const end = /[.!?]$/.test(message) ? '' : '.';
			throw new AgentError(
				'invalid_operation',
				`Operation ${index + 1} (${operation.op}): ${message}${end} Nothing was changed.`
			);
		}
	});
	const { names, free, notes: ownNotes } = builder.report();
	const notes = [...ownNotes, ...imageNotes];
	const difference = changes(sketch, draft);
	const report = {
		...difference,
		...(Object.keys(names).length ? { names } : {}),
		degreesOfFreedom: degreesOfFreedom(draft),
		...(free.length ? { free } : {}),
		solver: solverState(draft),
		...boundsReport(draft),
		...regionsReport(draft),
		...changedImages(sketch, draft),
		...(JSON.stringify(sketch.sheet) === JSON.stringify(draft.sheet) ? {} : { sheet: null, ...sheetReport(draft) }),
		...(notes.length ? { notes } : {}),
	};
	if (dryRun) {
		const tried = { dryRun: true, version, ...report };
		if (!picture || !host.screenshot) return tried;
		const { highlight, ...options } = picture;
		const { created = [], moved = [], removed = [] } = highlight ? difference : {};
		return host
			.screenshot(options, { sketch: draft, changed: [...created.map(({ id }) => id), ...moved], removed })
			.then(drawn => ({ ...tried, picture: drawn }));
	}
	const first = !sketch.getBoundingBox();
	sketch.applySnapshot(draft.takeSnapshot(), label);
	host.changed(label, first);
	return { version: revision.version, ...report };
}
