export const route = "codex-auth.route";
export const speed = "codex-auth.speed";
export const tiers = [
  { value: "default", label: "Normal" },
  {
    value: "flex",
    label: "Flex",
    description: "Slower processing, reduced usage",
  },
  {
    value: "priority",
    label: "Fast",
    description: "Priority processing may cost more",
  },
] as const;

export function serviceTier(value: unknown) {
  if (value === "fast" || value === "priority") return "priority";
  if (value === "flex") return "flex";
  return "default";
}

export function openCodeControls(
  mode: string | undefined,
  options?: Record<string, unknown>
) {
  const plan = options?.plan_mode === true;
  return {
    modeId: plan ? "plan" : "build",
    // Never translate permission review to automatic approval.
    providerOptions: { auto_accept: !plan && mode === "full-access" },
  };
}

export const controlId = "codex-auth.controls";
export type Model = {
  id: string;
  label: string;
  thinkingOptions?: readonly { id: string; label?: string }[] | null;
};

export const profilePrefix = "codex-auth-";
export function profile(provider: string) {
  const match = /^codex-auth-(opencode|pi|omp)-([a-z][a-z0-9-]*)$/.exec(
    provider
  );
  return match ? { harness: match[1], keyId: match[2] } : null;
}
