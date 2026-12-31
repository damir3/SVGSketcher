import type { Vec2 } from '../../../math/vector';
import { createLeader } from '../../../model/leaders';
import type { SketchDocument } from '../../../model/sketch';
import type { LeaderConstraint } from '../../../solver/constraints';
import { NoteTool } from './note';

/** A note with an arrow. */
export class LeaderTool extends NoteTool<LeaderConstraint, 'text' | 'below'> {
	readonly id = 'leader' as const;
	protected readonly hint = 'Click to place the text';

	constructor() {
		super([
			{ id: 'text', label: 'Text', type: 'text', placeholder: '5×45°' },
			{ id: 'below', label: 'Below', type: 'text', placeholder: 'Optional' },
		]);
	}

	protected create(sketch: SketchDocument, targetId: string, touch: Vec2, id?: string): LeaderConstraint | null {
		return createLeader(sketch, targetId, 'Text', { touch }, id);
	}

	protected getDefaults() {
		return { text: '', below: '' };
	}

	protected fill(leader: LeaderConstraint, preview: boolean): void {
		leader.text = this.popup.getStringValue('text').trim() || (preview ? 'Text' : '');
		const below = this.popup.getStringValue('below').trim();
		if (below) leader.below = below;
		else delete leader.below;
	}

	protected check() {
		return this.popup.getStringValue('text').trim() ? null : { field: 'text' as const, message: 'Write the text' };
	}
}
