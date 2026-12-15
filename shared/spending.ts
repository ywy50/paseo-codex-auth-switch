import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const spendingRow = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string(),
  measuredCycle: z.boolean(),
  lifetimeUsd: z.number(),
  cycleUsd: z.number(),
  allowanceUsd: z.number().nullable(),
  remainingUsd: z.number().nullable(),
  cycleStartsAt: z.string(),
  resetsAt: z.string(),
  firstTrackedAt: z.string().nullable(),
  missingSamples: z.number(),
});
export const spendingState = z.object({
  keys: z.array(spendingRow),
  sessions: z.record(z.string(), z.number()),
  updatedAt: z.string(),
});
export type SpendingState = z.infer<typeof spendingState>;
export const spending = defineRpc({
  name: "codex-auth.spending",
  input: z.object({ agentId: z.string().optional() }),
  output: spendingState,
});
export const setCycleSpend = defineRpc({
  name: "codex-auth.set-cycle-spend",
  input: z.object({
    keyId: z.string(),
    amount: z.number().finite().nonnegative(),
  }),
  output: z.object({ ok: z.literal(true) }),
});
export const newCycle = defineRpc({
  name: "codex-auth.new-cycle",
  input: z.object({ keyId: z.string() }),
  output: z.object({ ok: z.literal(true) }),
});
const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});
export const usd = currency.format;
