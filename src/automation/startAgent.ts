import type { Viewport } from '../canvas/viewport';
import { fetchLink } from '../model/io/fetchLink';
import { AgentConnection } from './agentConnection';
import { AgentPanel } from './agentPanel';
import { createCommands } from './commands';
import type { AutomationHost } from './host';
import { decodeImage } from './images';
import { createPageAgent, createPageTools, registerPageTools, type ModelContext, type PageAgent } from './pageTools';
import { takeScreenshot } from './screenshot';

/** What the application gives to be driven by an agent. */
export interface AgentTarget
	extends Omit<AutomationHost, 'tabVisible' | 'confirmReplace' | 'viewportState' | 'screenshot' | 'loadImage'> {
	readonly viewport: Viewport;
	showToast(message: string, durationMs?: number): void;
}

const refusalMs = 10_000;

declare global {
	interface Window {
		/** For an agent that controls the browser. */
		svgSketcher?: PageAgent;
	}
	interface Document {
		modelContext?: ModelContext;
	}
}

function tabStorage(): Storage | undefined {
	try {
		return sessionStorage;
	} catch {
		return undefined;
	}
}

/**
 * Lets agents work in the tab: one on this computer, once the user gives its connection code, and one that controls
 * the browser. The latter could press every button of the page anyway, so it needs no code.
 */
export function startAgent(target: AgentTarget): void {
	const { sketch, viewport } = target;
	const host: AutomationHost = {
		...target,
		tabVisible: () => document.visibilityState === 'visible',
		confirmReplace: question => panel.confirmReplace(question),
		viewportState: () => viewport.getState(),
		screenshot: (options, draft) => takeScreenshot(sketch, viewport, options, draft),
		loadImage: decodeImage,
	};
	const execute = createCommands(host);
	const connection = new AgentConnection({
		execute,
		changed: () => panel.refresh(),
		refused: message => target.showToast(message, refusalMs),
		storage: tabStorage(),
	});
	const panel = new AgentPanel(connection, () => sketch.historyLabels());

	window.addEventListener('focus', () => connection.focus());
	window.addEventListener('hashchange', () => panel.readLink());
	connection.resume();
	panel.readLink();

	const tools = createPageTools(execute, fetchLink);
	window.svgSketcher = createPageAgent(tools);
	if (document.modelContext) void registerPageTools(document.modelContext, tools);
}
