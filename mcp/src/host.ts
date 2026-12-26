import type { AgentCommandName, AgentCommands, ConnectionCode } from '../../src/automation/protocol';

export interface RequestOptions {
	timeout?: number;
	signal?: AbortSignal;
}

/** Runs commands on a sketch: in an SVG Sketcher tab, or in this process. */
export interface CommandHost {
	request<Name extends AgentCommandName>(command: Name, params: AgentCommands[Name]['params'], options?: RequestOptions): Promise<AgentCommands[Name]['result']>;
	/** The sketch was written to a file as it was in this version. A tab leaves saving to the user. */
	saved?(version: string): void;
	close(): Promise<void>;
}

/** How a tab gets connected. */
export interface TabConnection {
	readonly code: ConnectionCode;
	readonly connectedTabs: number;
}
