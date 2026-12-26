import { SketchDocument } from '../model/sketch';
import type { AutomationHost } from './host';
import { AgentError, type LineTypeName, type SketchEdit, type SketchOperation } from './protocol';
import { SketchBuilder } from './sketchBuilder';
import { isModifyOperation, modify } from './sketchModify';
import {
	boundsReport,
	degreesOfFreedom,
	isDrawnCurve,
	ownConstraints,
	place,
	regionsReport,
	round,
	solverState,
} from './sketchReport';

type Report = Record<string, unknown>;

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
		if (ownConstraints.has(constraint.type) || sketch.isSplineInternalConstraint(constraint)) continue;
		found.set(constraint.id, { type: constraint.type, shape: '' });
	}
	return found;
}

function changes(before: SketchDocument, after: SketchDocument): Report {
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

function apply(sketch: SketchDocument, builder: SketchBuilder, operation: SketchOperation): void {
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
		case 'remove':
			builder.removeAll(operation.ids);
			break;
		case 'set_line_type':
			for (const id of operation.ids) setLineType(sketch, builder.known(id), operation.type);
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
export function editSketch(host: AutomationHost, edit: SketchEdit, signal?: AbortSignal): Report {
	const { expectedVersion, label, operations, dryRun } = edit;
	const { sketch, revision } = host;
	checkFree(host, signal);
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
	operations.forEach((operation, index) => {
		try {
			apply(draft, builder, operation);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const end = /[.!?]$/.test(message) ? '' : '.';
			throw new AgentError(
				'invalid_operation',
				`Operation ${index + 1} (${operation.op}): ${message}${end} Nothing was changed.`
			);
		}
	});
	const { names, free, notes } = builder.report();
	const report = {
		...changes(sketch, draft),
		...(Object.keys(names).length ? { names } : {}),
		degreesOfFreedom: degreesOfFreedom(draft),
		...(free.length ? { free } : {}),
		solver: solverState(draft),
		...boundsReport(draft),
		...regionsReport(draft),
		...(notes.length ? { notes } : {}),
	};
	if (dryRun) return { dryRun: true, version, ...report };
	const first = !sketch.getBoundingBox();
	sketch.applySnapshot(draft.takeSnapshot(), label);
	host.changed(label, first);
	return { version: revision.version, ...report };
}
