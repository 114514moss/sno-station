import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import DatabaseConstructor from "better-sqlite3";
import { parseWireEnvelope } from "./envelope-schema.js";
import { getBufferPath, type PathEnv } from "./paths.js";
import type { WireEnvelope } from "./types.js";

/** The exact subset of a local event row needed by read-only commands. */
export interface LocalEventRow {
	rowid: number;
	event_id: string;
	machine_id: string;
	agent_id: string;
	chain_epoch: number;
	seq: number;
	self_hash: string;
	prev: string;
	payload: Buffer;
	shipped: number;
	terminal: number;
	created_at: number;
	attempts: number;
}

export interface LocalChainTail {
	machine_id: string;
	agent_id: string;
	chain_epoch: number;
	last_seq: number;
	last_self_hash: string;
	updated_at: number;
}

export interface LocalStoreSnapshot {
	rows: LocalEventRow[];
	tails: LocalChainTail[];
	hasChainTailTable: boolean;
}

const ROW_COLUMNS = `rowid, event_id, machine_id, agent_id, chain_epoch, seq, self_hash, prev,
	payload, shipped, terminal, created_at, attempts`;

export function getLocalReadPath(env: PathEnv = process.env): string {
	return getBufferPath(env);
}

/**
 * Reads a private temporary copy of an existing buffer and opens that copy strictly
 * read-only. This avoids the writable BufferStore path, never creates or changes the
 * original database, and also avoids SQLite's read-only WAL sidecar behavior in the
 * profile directory. A missing buffer is an explicit "no local records" state.
 */
export function readLocalStore(path: string): LocalStoreSnapshot | null {
	if (!existsSync(path)) {
		return null;
	}
	const tempDir = mkdtempSync(join(tmpdir(), "sno-observe-read-"));
	const copyPath = join(tempDir, "buffer.db");
	try {
		copyFileSync(path, copyPath);
		// Include a retained WAL so a live writer's not-yet-checkpointed rows are visible.
		if (existsSync(`${path}-wal`)) copyFileSync(`${path}-wal`, `${copyPath}-wal`);
		const db = new DatabaseConstructor(copyPath, { readonly: true, fileMustExist: true });
		try {
			db.pragma("query_only = ON");
			const transaction = db.transaction((): LocalStoreSnapshot => {
				const rows = db
					.prepare(`SELECT ${ROW_COLUMNS} FROM events ORDER BY rowid ASC`)
					.all() as LocalEventRow[];
				const hasChainTailTable =
					db
						.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'chain_tail'")
						.get() !== undefined;
				const tails = hasChainTailTable
					? (db
							.prepare(
								"SELECT machine_id, agent_id, chain_epoch, last_seq, last_self_hash, updated_at FROM chain_tail",
							)
							.all() as LocalChainTail[])
					: [];
				return { rows, tails, hasChainTailTable };
			});
			return transaction();
		} finally {
			db.close();
		}
	} finally {
		rmSync(tempDir, { recursive: true, force: true });
	}
}

export function decodeLocalEnvelope(row: LocalEventRow): WireEnvelope {
	return parseWireEnvelope(row.payload);
}
