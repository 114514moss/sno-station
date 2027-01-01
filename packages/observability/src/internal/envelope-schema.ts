import { z } from "zod";
import { agentIdSchema, consentValueSchema, eventLaneSchema, eventTypeSchema } from "./schemas.js";
import type { EventScope, JsonValue, WireEnvelope } from "./types.js";

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
	z.union([
		z.string(),
		z.number().finite(),
		z.boolean(),
		z.null(),
		z.array(jsonValueSchema),
		z.record(z.string(), jsonValueSchema),
	]),
);

const digestSchema = z.string().regex(/^[a-f0-9]{64}$/u);
const eventScopeSchema = z
	.object({
		user_id: z.string().min(1),
		machine_id: z.string().min(1),
		agent_id: agentIdSchema,
		project_id: z.string().optional(),
		user_account_id: z.string().optional(),
	})
	.passthrough()
	.transform((value) => value as EventScope);

export const wireEnvelopeSchema: z.ZodType<WireEnvelope> = z
	.object({
		schema_version: z.literal("v1"),
		event_id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u),
		event_type: eventTypeSchema,
		lane: eventLaneSchema,
		ts_edge_ms: z.number().int().nonnegative(),
		consent_level: consentValueSchema,
		redacted: z.boolean(),
		chain_epoch: z.number().int().nonnegative(),
		seq: z.number().int().nonnegative(),
		scope: eventScopeSchema,
		hash_chain: z.object({ prev: z.string().min(1), self: digestSchema }).strict(),
		payload: z.record(z.string(), jsonValueSchema),
	})
	.strict();

export function parseWireEnvelope(payload: Buffer | string): WireEnvelope {
	const text = typeof payload === "string" ? payload : payload.toString("utf8");
	let decoded: unknown;
	try {
		decoded = JSON.parse(text);
	} catch {
		throw new Error("stored envelope is not valid JSON");
	}
	const parsed = wireEnvelopeSchema.safeParse(decoded);
	if (!parsed.success) {
		throw new Error(`stored envelope is invalid: ${parsed.error.issues[0]?.path.join(".") || "root"}`);
	}
	return parsed.data;
}
