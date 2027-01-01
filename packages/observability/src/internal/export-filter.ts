import type { AgentId, EventLane, EventType, WireEnvelope } from "./types.js";

/** Filters select already-stored, already-redacted events. They never rewrite a chain. */
export interface ExportFilter {
	agentIds?: readonly AgentId[];
	lanes?: readonly EventLane[];
	eventTypes?: readonly EventType[];
	sinceMs?: number;
	untilMs?: number;
}

export function hasActiveFilter(filter: ExportFilter | undefined): boolean {
	if (filter === undefined) return false;
	return (
		filter.agentIds !== undefined ||
		filter.lanes !== undefined ||
		filter.eventTypes !== undefined ||
		filter.sinceMs !== undefined ||
		filter.untilMs !== undefined
	);
}

export function matchesExportFilter(
	envelope: WireEnvelope,
	filter: ExportFilter | undefined,
): boolean {
	if (filter === undefined) return true;
	if (filter.agentIds !== undefined && !filter.agentIds.includes(envelope.scope.agent_id)) {
		return false;
	}
	if (filter.lanes !== undefined && !filter.lanes.includes(envelope.lane)) {
		return false;
	}
	if (filter.eventTypes !== undefined && !filter.eventTypes.includes(envelope.event_type)) {
		return false;
	}
	if (filter.sinceMs !== undefined && envelope.ts_edge_ms < filter.sinceMs) {
		return false;
	}
	if (filter.untilMs !== undefined && envelope.ts_edge_ms > filter.untilMs) {
		return false;
	}
	return true;
}
