import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseWireEnvelope } from "../../../../packages/observability/dist/internal/envelope-schema.js";
import { verifyLocalRows } from "../../../../packages/observability/dist/internal/local-verify.js";
import { buildTimeline } from "../../../../packages/observability/dist/internal/timeline.js";
import { exportLocalSnapshot } from "../../../../packages/observability/dist/internal/export.js";
import { computeSelfHash } from "../../../../packages/observability/dist/internal/canonical-hash.js";
import { sha256Hex } from "../../../../packages/observability/dist/internal/hash.js";

const envelope = {
	schema_version: "v1",
	event_id: "018f7d0c-fd8b-7ccf-9b9b-0a2ea938ad0d",
	event_type: "agent.identify",
	lane: "memory",
	ts_edge_ms: 1000,
	consent_level: "metadata-only",
	redacted: false,
	chain_epoch: 0,
	seq: 0,
	scope: { user_id: "u_test", machine_id: "m_test", agent_id: "codex" },
	hash_chain: { prev: "GENESIS", self: "0".repeat(64) },
	payload: {},
};

function signed(value) {
	const self = computeSelfHash({
		eventId: value.event_id, eventType: value.event_type, tsEdgeMs: value.ts_edge_ms, scope: value.scope,
		chainEpoch: value.chain_epoch, seq: value.seq, consentLevel: value.consent_level, redacted: value.redacted,
		payload: value.payload, prev: value.hash_chain.prev,
	});
	return { ...value, hash_chain: { ...value.hash_chain, self } };
}

function row(overrides = {}) {
	return {
		rowid: 1, event_id: envelope.event_id, machine_id: "m_test", agent_id: "codex",
		chain_epoch: 0, seq: 0, self_hash: "0".repeat(64), prev: "GENESIS",
		payload: Buffer.from(JSON.stringify(envelope)), shipped: 0, terminal: 0,
		created_at: 1000, attempts: 0, ...overrides,
	};
}

describe("local audit pure helpers", () => {
	it("parses only complete v1 envelopes", () => {
		assert.deepEqual(parseWireEnvelope(JSON.stringify(envelope)), envelope);
		assert.throws(() => parseWireEnvelope("{"));
		assert.throws(() => parseWireEnvelope(JSON.stringify({ ...envelope, schema_version: "v2" })));
	});

	it("includes consent-off terminal rows in filtered export and timeline", () => {
		const off = { ...envelope, consent_level: "off" };
		const item = row({ payload: Buffer.from(JSON.stringify(off)), terminal: 1 });
		const snapshot = { rows: [item], tails: [], hasChainTailTable: false };
		const exported = exportLocalSnapshot(snapshot, { format: "jsonl", filter: { agentIds: ["codex"] } });
		assert.equal(exported.rowCount, 1);
		assert.match(new TextDecoder().decode(exported.data), /"consent_level":"off"/);
		const timeline = buildTimeline(snapshot, { agentIds: ["codex"] });
		assert.equal(timeline.returned, 1);
		assert.equal(timeline.events[0].terminal, true);
	});

	it("sorts timeline by event time then rowid and applies limit", () => {
		const a = row({ rowid: 1, payload: Buffer.from(JSON.stringify({ ...envelope, ts_edge_ms: 2000 })) });
		const b = row({ rowid: 2, payload: Buffer.from(JSON.stringify({ ...envelope, ts_edge_ms: 1000 })) });
		const snapshot = { rows: [a, b], tails: [], hasChainTailTable: false };
		const result = buildTimeline(snapshot, { order: "asc", limit: 1 });
		assert.equal(result.returned, 1);
		assert.equal(result.has_more, true);
		assert.equal(result.events[0].rowid, 2);
	});

	it("marks a retained suffix partial rather than corrupt", () => {
		const suffixEnvelope = signed({ ...envelope, seq: 3, hash_chain: { prev: "a".repeat(64), self: "0".repeat(64) } });
		const suffix = row({ seq: 3, payload: Buffer.from(JSON.stringify(suffixEnvelope)), self_hash: suffixEnvelope.hash_chain.self, prev: suffixEnvelope.hash_chain.prev });
		const result = verifyLocalRows({ rows: [suffix], tails: [{ machine_id: "m_test", agent_id: "codex", chain_epoch: 0, last_seq: 3, last_self_hash: suffixEnvelope.hash_chain.self, updated_at: 1 }], hasChainTailTable: true });
		assert.equal(result.status, "partial");
		assert.equal(result.corrupt_issue_count, 0);
		assert.equal(result.complete, false);
	});
});
