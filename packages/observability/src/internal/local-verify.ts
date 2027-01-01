import { computeSelfHash } from "./canonical-hash.js";
import { decodeLocalEnvelope, type LocalEventRow, type LocalStoreSnapshot } from "./local-store.js";
import type { WireEnvelope } from "./types.js";

export type LocalVerifyStatus = "verified" | "partial" | "corrupt" | "unavailable";
export type LocalVerifyIssueKind = "corrupt" | "partial";

export interface LocalVerifyIssue {
	kind: LocalVerifyIssueKind;
	code: string;
	message: string;
	rowid?: number;
	event_id?: string;
	chain?: string;
}

export interface LocalVerifyResult {
	command: "verify";
	mode: "local";
	status: LocalVerifyStatus;
	verified: boolean;
	complete: boolean;
	row_count: number;
	chain_count: number;
	partial_chain_count: number;
	corrupt_issue_count: number;
	partial_issue_count: number;
	issues: LocalVerifyIssue[];
	coverage: "retained-local-buffer-only";
	limitations: string[];
}

interface ChainState {
	key: string;
	lastSeq: number;
	lastSelf: string;
	lastRow: LocalEventRow;
}

const GENESIS = "GENESIS";
const LIMITATIONS = [
	"This verifies only rows currently retained in the local buffer; it cannot prove completeness after retention or external deletion.",
	"Hash chains are unkeyed local SHA-256 and are not a remote anchor or server-side proof.",
	"Remote audit verification is a separate operation and is not called by local verify.",
];

function chainKey(row: Pick<LocalEventRow, "machine_id" | "agent_id" | "chain_epoch">): string {
	return `${row.machine_id}\u0000${row.agent_id}\u0000${row.chain_epoch}`;
}

function issue(
	kind: LocalVerifyIssueKind,
	code: string,
	message: string,
	row?: LocalEventRow,
	chain?: string,
): LocalVerifyIssue {
	return {
		kind,
		code,
		message,
		...(row === undefined ? {} : { rowid: row.rowid, event_id: row.event_id }),
		...(chain === undefined ? {} : { chain }),
	};
}

/** Pure local verification. It never opens a database, touches the network, or writes logs. */
export function verifyLocalRows(snapshot: LocalStoreSnapshot): LocalVerifyResult {
	const issues: LocalVerifyIssue[] = [];
	const chains = new Map<string, ChainState>();

	for (const row of snapshot.rows) {
		let envelope: WireEnvelope;
		try {
			envelope = decodeLocalEnvelope(row);
		} catch {
			issues.push(issue("corrupt", "invalid_envelope", "stored envelope is not a valid v1 wire envelope", row));
			continue;
		}

		let selfHash: string | undefined;
		try {
			selfHash = computeSelfHash({
				eventId: envelope.event_id,
				eventType: envelope.event_type,
				tsEdgeMs: envelope.ts_edge_ms,
				scope: envelope.scope,
				chainEpoch: envelope.chain_epoch,
				seq: envelope.seq,
				consentLevel: envelope.consent_level,
				redacted: envelope.redacted,
				payload: envelope.payload,
				prev: envelope.hash_chain.prev,
			});
		} catch {
			issues.push(issue("corrupt", "hash_input_invalid", "envelope cannot be canonicalized for hashing", row));
		}

		if (row.event_id !== envelope.event_id) {
			issues.push(issue("corrupt", "row_event_id_mismatch", "row event_id does not match envelope", row));
		}
		if (row.machine_id !== envelope.scope.machine_id) {
			issues.push(issue("corrupt", "row_machine_id_mismatch", "row machine_id does not match envelope scope", row));
		}
		if (row.agent_id !== envelope.scope.agent_id) {
			issues.push(issue("corrupt", "row_agent_id_mismatch", "row agent_id does not match envelope scope", row));
		}
		if (row.chain_epoch !== envelope.chain_epoch) {
			issues.push(issue("corrupt", "row_chain_epoch_mismatch", "row chain_epoch does not match envelope", row));
		}
		if (row.seq !== envelope.seq) {
			issues.push(issue("corrupt", "row_seq_mismatch", "row seq does not match envelope", row));
		}
		if (row.self_hash !== envelope.hash_chain.self) {
			issues.push(issue("corrupt", "row_self_mismatch", "row self_hash does not match envelope", row));
		}
		if (row.prev !== envelope.hash_chain.prev) {
			issues.push(issue("corrupt", "row_prev_mismatch", "row prev does not match envelope", row));
		}
		if (selfHash !== undefined && selfHash !== envelope.hash_chain.self) {
			issues.push(issue("corrupt", "self_hash_mismatch", "envelope self hash does not match canonical preimage", row));
		}

		const key = chainKey(row);
		const previous = chains.get(key);
		if (previous === undefined) {
			if (envelope.seq === 0) {
				if (envelope.hash_chain.prev !== GENESIS) {
					issues.push(issue("corrupt", "genesis_prev_mismatch", "seq 0 chain must start at GENESIS", row, key));
				}
				if (envelope.event_type !== "agent.identify") {
					issues.push(issue("corrupt", "genesis_event_type", "seq 0 chain must be agent.identify", row, key));
				}
			} else {
				issues.push(issue("partial", "retained_prefix_gap", "retained chain starts after seq 0", row, key));
				if (envelope.hash_chain.prev === GENESIS) {
					issues.push(issue("corrupt", "nonzero_genesis_prev", "seq greater than 0 cannot use GENESIS prev", row, key));
				}
			}
			chains.set(key, {
				key,
				lastSeq: envelope.seq,
				lastSelf: envelope.hash_chain.self,
				lastRow: row,
			});
			continue;
		}

		if (envelope.seq !== previous.lastSeq + 1) {
			issues.push(issue("corrupt", "seq_gap", "sequence numbers in a retained chain must be consecutive", row, key));
		}
		if (envelope.hash_chain.prev !== previous.lastSelf) {
			issues.push(issue("corrupt", "prev_link_mismatch", "envelope prev does not match previous retained self hash", row, key));
		}
		if (envelope.seq === 0) {
			if (envelope.hash_chain.prev !== GENESIS) {
				issues.push(issue("corrupt", "genesis_prev_mismatch", "seq 0 chain must start at GENESIS", row, key));
			}
			if (envelope.event_type !== "agent.identify") {
				issues.push(issue("corrupt", "genesis_event_type", "seq 0 chain must be agent.identify", row, key));
			}
		}
		previous.lastSeq = envelope.seq;
		previous.lastSelf = envelope.hash_chain.self;
		previous.lastRow = row;
	}

	if (!snapshot.hasChainTailTable) {
		if (snapshot.rows.length > 0) {
			issues.push(issue("partial", "tail_metadata_missing", "chain_tail table is unavailable; trailing completeness cannot be checked"));
		}
	} else {
		const tailsByKey = new Map<string, LocalStoreSnapshot["tails"][number]>();
		for (const tail of snapshot.tails) {
			tailsByKey.set(chainKey(tail), tail);
		}
		for (const chain of chains.values()) {
			const tail = tailsByKey.get(chain.key);
			if (tail === undefined) {
				issues.push(issue("partial", "tail_missing", "retained chain has no chain_tail metadata", chain.lastRow, chain.key));
				continue;
			}
			if (tail.last_seq > chain.lastSeq) {
				issues.push(issue("partial", "tail_ahead", "chain_tail is ahead of retained rows", chain.lastRow, chain.key));
			} else if (tail.last_seq < chain.lastSeq) {
				issues.push(issue("corrupt", "tail_behind_rows", "chain_tail is behind retained rows", chain.lastRow, chain.key));
			} else if (tail.last_self_hash !== chain.lastSelf) {
				issues.push(issue("corrupt", "tail_hash_mismatch", "chain_tail self hash does not match retained tail", chain.lastRow, chain.key));
			}
			tailsByKey.delete(chain.key);
		}
		for (const _tail of tailsByKey.values()) {
			issues.push(issue("partial", "tail_without_rows", "chain_tail has no retained rows for this epoch"));
		}
	}

	const corruptIssueCount = issues.filter((entry) => entry.kind === "corrupt").length;
	const partialIssueCount = issues.filter((entry) => entry.kind === "partial").length;
	const partialChainCount = new Set(
		issues.filter((entry) => entry.kind === "partial" && entry.chain !== undefined).map((entry) => entry.chain),
	).size;
	const status: LocalVerifyStatus =
		corruptIssueCount > 0 ? "corrupt" : partialIssueCount > 0 ? "partial" : "verified";
	return {
		command: "verify",
		mode: "local",
		status,
		verified: corruptIssueCount === 0,
		complete: status === "verified",
		row_count: snapshot.rows.length,
		chain_count: chains.size,
		partial_chain_count: partialChainCount,
		corrupt_issue_count: corruptIssueCount,
		partial_issue_count: partialIssueCount,
		issues,
		coverage: "retained-local-buffer-only",
		limitations: [...LIMITATIONS],
	};
}

export function unavailableVerify(reason: "buffer_missing" | "buffer_unreadable"): LocalVerifyResult {
	return {
		command: "verify",
		mode: "local",
		status: "unavailable",
		verified: false,
		complete: false,
		row_count: 0,
		chain_count: 0,
		partial_chain_count: 0,
		corrupt_issue_count: 0,
		partial_issue_count: 0,
		issues: [{
			kind: "partial",
			code: reason,
			message: reason === "buffer_missing" ? "local buffer does not exist" : "local buffer could not be read",
		}],
		coverage: "retained-local-buffer-only",
		limitations: [...LIMITATIONS],
	};
}
