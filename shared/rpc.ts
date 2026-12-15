import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
export const mode = z.union([
  z.enum(["regular", "api"]),
  z.string().regex(/^api:[a-z][a-z0-9-]*$/),
]);
export type AuthMode = z.infer<typeof mode>;
export const keyMode = (id: string): AuthMode =>
  id === "default" ? "api" : `api:${id}`;
export const selectedKeyId = (selection: AuthMode): string | null =>
  selection === "regular"
    ? null
    : selection === "api"
      ? "default"
      : selection.slice(4);
export const modesSchema = z.record(z.string(), mode);
export const state = defineRpc({
  name: "codex-auth.state",
  input: z.object({}),
  output: modesSchema,
});
export const keyFiles = defineRpc({
  name: "codex-auth.key-files",
  input: z.object({}),
  output: z.array(z.object({ id: z.string(), name: z.string() })),
});
export const choose = defineRpc({
  name: "codex-auth.choose",
  input: z.object({ agentId: z.string(), mode }),
  output: z.object({ ok: z.literal(true) }),
});
export const report = defineRpc({
  name: "codex-auth.client-report",
  input: z.object({ registered: z.number(), error: z.string().optional() }),
  output: z.object({ ok: z.literal(true) }),
});
