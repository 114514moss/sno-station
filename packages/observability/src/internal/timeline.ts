import { decodeLocalEnvelope, type LocalEventRow, type LocalStoreSnapshot } from "./local-store.js";
import { matchesExportFilter, type ExportFilter } from "./export-filter.js";
import type { WireEnvelope } from "./types.js";

export interface TimelineQuery extends ExportFilter {
	limit?: number;
	order?: "asc" | "desc";
	includePayload?: boolean;
}

export interface TimelineEntry {
	rowid: number;
	recorded_at_ms: number;
	shipped: boolean;
	terminal: boolean;
	attempts: number;
	envelope: Omit<WireEnvelope, "payload"> & { payload?: WireEnvelope["payload"] };
}

export interface TimelineResult {
	command: "timeline";
	schema_version: "timeline.v1";
	order: "asc" | "desc";
	limit: number | null;
	total_retained: number;
	returned: number;
	invalid_row_count: number;
	has_more: boolean;
	coverage: "retained-local-buffer-only";
	events: TimelineEntry[];
}

function compareRows(
	left: { row: LocalEventRow; envelope: WireEnvelope },
	right: { row: LocalEventRow; envelope: WireEnvelope },
): number {
	const byTime = left.envelope.ts_edge_ms - right.envelope.ts_edge_ms;
	if (byTime !== 0) return byTime;
	return left.row.rowid - right.row.rowid;
}

export function buildTimeline(snapshot: LocalStoreSnapshot, query: TimelineQuery = {}): TimelineResult {
	const order = query.order ?? "asc";
	const limit = query.limit ?? null;
	const entries: { row: LocalEventRow; envelope: WireEnvelope }[] = [];
	let invalidRowCount = 0;
	const filter = {
		...(query.agentIds === undefined ? {} : { agentIds: query.agentIds }),
		...(query.lanes === undefined ? {} : { lanes: query.lanes }),
		...(query.eventTypes === undefined ? {} : { eventTypes: query.eventTypes }),
		...(query.sinceMs === undefined ? {} : { sinceMs: query.sinceMs }),
		...(query.untilMs === undefined ? {} : { untilMs: query.untilMs }),
	} satisfies ExportFilter;

	for (const row of snapshot.rows) {
		let envelope: WireEnvelope;
		try {
			envelope = decodeLocalEnvelope(row);
		} catch {
			invalidRowCount += 1;
			continue;
		}
		if (!matchesExportFilter(envelope, filter)) continue;
		entries.push({ row, envelope });
	}
	entries.sort((left, right) => (order === "asc" ? compareRows(left, right) : compareRows(right, left)));
	const total = entries.length;
	const selected = limit === null ? entries : entries.slice(0, limit);
	return {
		command: "timeline",
		schema_version: "timeline.v1",
		order,
		limit,
		total_retained: total,
		returned: selected.length,
		invalid_row_count: invalidRowCount,
		has_more: selected.length < total,
		coverage: "retained-local-buffer-only",
		events: selected.map(({ row, envelope }) => {
			const entry: TimelineEntry["envelope"] = query.includePayload === true
				? envelope
				: withoutPayload(envelope);
			return {
				rowid: row.rowid,
				recorded_at_ms: row.created_at,
				shipped: row.shipped === 1,
				terminal: row.terminal === 1,
				attempts: row.attempts,
				envelope: entry,
			};
		}),
	};
}

function withoutPayload(envelope: WireEnvelope): Omit<WireEnvelope, "payload"> {
	const { payload: _payload, ...metadata } = envelope;
	return metadata;
}
