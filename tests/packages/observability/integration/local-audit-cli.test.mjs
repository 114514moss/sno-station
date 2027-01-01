import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import DatabaseConstructor from "better-sqlite3";
import { BufferStore } from "../../../../packages/observability/dist/internal/buffer-store.js";
import { readLocalStore } from "../../../../packages/observability/dist/internal/local-store.js";

const cli = resolve(import.meta.dirname, "../../../../packages/observability/dist/bin/sno-observe.js");
const base = mkdtempSync(join(tmpdir(), "sno-local-audit-"));
let workIndex = 0;

after(() => rmSync(base, { recursive: true, force: true }));

function tempProfile() {
	const dir = join(base, `profile-${workIndex++}`);
	mkdirSync(dir, { recursive: true });
	return dir;
}

function seed(dir, { close = true } = {}) {
	const dbPath = join(dir, "buffer.db");
	const store = new BufferStore(dbPath);
	const machine = "018f7d0c-fd8b-7ccf-9b9b-0a2ea938ad0d";
	const scope = { user_id: "u_local_audit", machine_id: machine, agent_id: "codex", project_id: "p_0123456789abcdef" };
	store.append({
		eventId: "01900000-0000-7000-8000-000000000001", eventType: "agent.identify", lane: "memory", tsEdgeMs: 1000,
		consentLevel: "metadata-only", redacted: false, scope,
		payload: { agent_id: "codex", machine_id: machine, sdk_version: "0.1.0" }, terminal: false,
	});
	store.append({
		eventId: "01900000-0000-7000-8000-000000000002", eventType: "memory.write", lane: "memory", tsEdgeMs: 2000,
		consentLevel: "metadata-only", redacted: false, scope,
		payload: { key_hash: "a".repeat(64), byte_len: 12, content_tokens: 3, tokens_method: "char_approximation" }, terminal: false,
	});
	const geminiScope = { ...scope, agent_id: "gemini" };
	store.append({
		eventId: "01900000-0000-7000-8000-000000000003", eventType: "agent.identify", lane: "memory", tsEdgeMs: 2500,
		consentLevel: "metadata-only", redacted: false, scope: geminiScope,
		payload: { agent_id: "gemini", machine_id: machine, sdk_version: "0.1.0" }, terminal: false,
	});
	store.append({
		eventId: "01900000-0000-7000-8000-000000000004", eventType: "memory.read", lane: "memory", tsEdgeMs: 3000,
		consentLevel: "off", redacted: true, scope: geminiScope,
		payload: { query_hash: "<content>", query_tokens: 0, k: 0, hit_count: 0, result_tokens: 0, latency_ms: 0, tokens_method: "tiktoken" }, terminal: true,
	});
	if (close) store.close();
	return { store, dbPath };
}

function env(dir) {
	return { ...process.env, SNO_PROFILE_DIR: dir, SNO_BUFFER_PATH: join(dir, "buffer.db") };
}

function run(dir, args) {
	return spawnSync(process.execPath, [cli, ...args], { env: env(dir), encoding: "utf8", timeout: 60_000 });
}

function directorySnapshot(dir) {
	return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => {
		const path = join(dir, entry.name);
		return [entry.name, createHash("sha256").update(readFileSync(path)).digest("hex"), statSync(path).size];
	}).sort();
}

describe("local audit CLI", () => {
	it("reads a live WAL buffer through a private copy without touching its directory", () => {
		const dir = tempProfile();
		const { store, dbPath } = seed(dir, { close: false });
		try {
			const before = directorySnapshot(dir);
			const snapshot = readLocalStore(dbPath);
			assert.notEqual(snapshot, null);
			assert.equal(snapshot?.rows.length, 4);
			assert.deepEqual(directorySnapshot(dir), before);
		} finally {
			store.close();
		}
	});

	it("runs timeline, filtered export, tarball export and verify with no profile writes", () => {
		const dir = tempProfile();
		const { dbPath } = seed(dir);
		const before = directorySnapshot(dir);

		const timeline = run(dir, ["timeline", "--order=desc", "--limit=2"]);
		assert.equal(timeline.status, 0, timeline.stderr);
		const timelineJson = JSON.parse(timeline.stdout);
		assert.equal(timelineJson.returned, 2);
		assert.equal(timelineJson.has_more, true);
		assert.equal(timelineJson.events[0].envelope.ts_edge_ms, 3000);
		assert.equal(timelineJson.events[0].envelope.payload, undefined);
		assert.equal(timelineJson.events[0].terminal, true);

		const filtered = run(dir, ["export", "--format=jsonl", "--agent=gemini", "--event-type=memory.read"]);
		assert.equal(filtered.status, 0, filtered.stderr);
		assert.equal(filtered.stdout.trim().split("\n").length, 1);
		assert.equal(JSON.parse(filtered.stdout.trim()).consent_level, "off");

		const tarPath = join(dir, "events.tar.gz");
		const tar = run(dir, ["export", `--path=${tarPath}`]);
		assert.equal(tar.status, 0, tar.stderr);
		assert.equal(JSON.parse(tar.stdout).row_count, 4);
		assert.equal(existsSync(tarPath), true);
		const tarList = spawnSync("tar", ["-tzf", tarPath], { encoding: "utf8" });
		assert.equal(tarList.status, 0, tarList.stderr);
		assert.match(tarList.stdout, /events\.jsonl/u);
		assert.match(tarList.stdout, /MANIFEST\.json/u);

		const verify = run(dir, ["verify", "--json"]);
		assert.equal(verify.status, 0, verify.stderr);
		const verified = JSON.parse(verify.stdout);
		assert.equal(verified.status, "verified");
		assert.equal(verified.row_count, 4);
		assert.equal(verified.chain_count, 2);

		const after = directorySnapshot(dir).filter(([name]) => name !== "events.tar.gz");
		assert.deepEqual(after, before);
		assert.equal(existsSync(join(dir, "identity.json")), false);
		assert.equal(existsSync(join(dir, "observe.log")), false);
		assert.equal(existsSync(join(dir, "state")), false);
		assert.equal(run(dir, ["export", `--path=${dbPath}`]).status, 2);
		assert.equal(run(dir, ["export", `--path=${join(dir, "nested", "..", "buffer.db")}`]).status, 2);
		if (process.platform === "win32") {
			assert.equal(run(dir, ["export", `--path=${dbPath.toUpperCase()}`]).status, 2);
		}
	});

	it("distinguishes corrupt records from retained-prefix gaps", () => {
		const corruptDir = tempProfile();
		seed(corruptDir);
		const corruptDb = join(corruptDir, "buffer.db");
		const mutate = new DatabaseConstructor(corruptDb);
		try {
			mutate.prepare("UPDATE events SET self_hash = ? WHERE rowid = 2").run("f".repeat(64));
		} finally {
			mutate.close();
		}
		const corrupt = run(corruptDir, ["verify", "--json"]);
		assert.equal(corrupt.status, 1, corrupt.stderr);
		const corruptJson = JSON.parse(corrupt.stdout);
		assert.equal(corruptJson.status, "corrupt");
		assert.equal(corruptJson.issues.some((entry) => entry.code === "row_self_mismatch"), true);

		const partialDir = tempProfile();
		seed(partialDir);
		const partialDb = join(partialDir, "buffer.db");
		const partialMutate = new DatabaseConstructor(partialDb);
		try {
			partialMutate.prepare("DELETE FROM events WHERE rowid = 1").run();
		} finally {
			partialMutate.close();
		}
		const partial = run(partialDir, ["verify", "--json"]);
		assert.equal(partial.status, 3, partial.stderr);
		const partialJson = JSON.parse(partial.stdout);
		assert.equal(partialJson.status, "partial");
		assert.equal(partialJson.corrupt_issue_count, 0);
	});

	it("exports empty CSV/JSONL and honors --data=false without stdout bytes", () => {
		const dir = tempProfile();
		const dbPath = join(dir, "buffer.db");
		const empty = new DatabaseConstructor(dbPath);
		try {
			empty.exec("CREATE TABLE events (event_id TEXT PRIMARY KEY, machine_id TEXT NOT NULL, agent_id TEXT NOT NULL, chain_epoch INTEGER NOT NULL, seq INTEGER NOT NULL, self_hash TEXT NOT NULL, prev TEXT NOT NULL, payload BLOB NOT NULL, shipped INTEGER NOT NULL DEFAULT 0, terminal INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0)");
		} finally {
			empty.close();
		}
		const csv = run(dir, ["export", "--format=csv"]);
		assert.equal(csv.status, 0, csv.stderr);
		assert.equal(csv.stdout, "event_id,event_type,ts_edge_ms,consent_level,redacted,agent_id,chain_epoch,seq,self,prev\n");
		const jsonl = run(dir, ["export", "--format=jsonl"]);
		assert.equal(jsonl.status, 0, jsonl.stderr);
		assert.equal(jsonl.stdout, "");

		const out = join(dir, "out.jsonl");
		const dataFalse = run(dir, ["export", "--format=jsonl", `--path=${out}`, "--data=false"]);
		assert.equal(dataFalse.status, 0, dataFalse.stderr);
		const summary = JSON.parse(dataFalse.stdout);
		assert.equal(summary.row_count, 0);
		assert.equal(summary.bytes, 0);
		assert.equal("data" in summary, false);
		assert.equal(existsSync(out), true);
		assert.equal(readFileSync(out, "utf8"), "");

		const invalid = run(dir, ["timeline", "--agent=bogus"]);
		assert.equal(invalid.status, 2);
		assert.notEqual(invalid.stderr.trim(), "");
		assert.equal(invalid.stdout, "");
		assert.equal(run(dir, ["verify", "--bogus"]).status, 2);
	});

	it("does not create a missing database for read commands", () => {
		const dir = tempProfile();
		const dbPath = join(dir, "buffer.db");
		const timeline = run(dir, ["timeline"]);
		assert.equal(timeline.status, 0, timeline.stderr);
		assert.equal(JSON.parse(timeline.stdout).returned, 0);
		const verify = run(dir, ["verify", "--json"]);
		assert.equal(verify.status, 3, verify.stderr);
		assert.equal(JSON.parse(verify.stdout).status, "unavailable");
		assert.equal(existsSync(dbPath), false);
	});
});
