import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const DEFAULT_KEY_FILE = "~/.secrets/paseo-codexapi";
export const keyId = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/, "Invalid key file identifier.");
export const keyPath = z
  .string()
  .trim()
  .min(1)
  .refine(
    (value) => /^(?:~[\\/]|\/|[A-Za-z]:[\\/]|\\\\)/.test(value),
    "Use an absolute path or a path starting with ~/ on the daemon machine.",
  );
// The same configured zones are validated on every settings edit. Keep
// successful lookups only, with a fixed cap for long-lived clients.
const validZones=new Set<string>();
export const budgetSchema = z.object({
  allowanceUsd: z.number().finite().nonnegative().nullable().default(null),
  billingDay: z.number().int().min(1).max(31).default(1),
  billingTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Enter a valid time in HH:MM format.").default("00:00"),
  timeZone: z
    .string()
    .trim()
    .min(1)
    .refine((value) => {
      try {
        if (validZones.has(value)) return true;
        new Intl.DateTimeFormat("en-US", { timeZone: value });
        if (validZones.size >= 64) validZones.clear();
        validZones.add(value);
        return true;
      } catch {
        return false;
      }
    }, "Use an IANA time zone, such as Asia/Singapore or UTC.")
    .default("UTC"),
});
export const harnesses = ["codex", "opencode", "pi", "omp"] as const;
export const harnessOptions = [
  {value:"codex",label:"Codex"},
  {value:"opencode",label:"OpenCode"},
  {value:"pi",label:"Pi"},
  {value:"omp",label:"Oh My Pi"},
] as const;
export const keyFileSchema = z.object({
  id: keyId,
  harness: z.enum(harnesses).optional(),
  newChatDefault: z.literal(true).optional(),
  name: z.string().trim().min(1, "Give each key file a name."),
  path: keyPath,
  priorSpend: z.object({
    earlierUsd: z.number().finite().nonnegative(),
    cycleUsd: z.number().finite().nonnegative(),
    at: z.number().int().nonnegative(),
  }).optional(),
  budget: budgetSchema.default({
    allowanceUsd: null,
    billingDay: 1, billingTime: "00:00",
    timeZone: "UTC",
  }),
});
export type KeyFile = z.infer<typeof keyFileSchema>;
export const defaultKeyFiles: KeyFile[] = [
  {
    id: "default",
    name: "API key",
    path: DEFAULT_KEY_FILE,
    budget: { allowanceUsd: null, billingDay: 1, billingTime: "00:00", timeZone: "UTC" },
  },
];

export const preferences = defineSettings({
  id: "credentials",
  scope: "host",
  version: 3,
  schema: z
    .object({
      keyFiles: z
        .array(keyFileSchema)
        .min(1, "Add at least one API key file.")
        .default(defaultKeyFiles),
    })
    .superRefine(({ keyFiles }, context) => {
      if (keyFiles.filter(key => key.newChatDefault).length > 1)
        context.addIssue({code: "custom", path: ["keyFiles"], message: "Choose only one default for new chats."});
      const ids = new Set<string>(),
        names = new Set<string>();
      keyFiles.forEach((key, index) => {
        if (ids.has(key.id))
          context.addIssue({
            code: "custom",
            path: ["keyFiles", index, "id"],
            message: "Each key file needs a unique identifier.",
          });
        if (names.has(key.name.toLowerCase()))
          context.addIssue({
            code: "custom",
            path: ["keyFiles", index, "name"],
            message: "Use a different name for each key file.",
          });
        ids.add(key.id);
        names.add(key.name.toLowerCase());
      });
    }),
  migrate: (values, fromVersion) => {
    if (fromVersion === 2) return values;
    if (fromVersion !== 1)
      throw new Error("Unsupported Codex Auth Switch settings version.");
    const old = z
      .object({ keyFile: keyPath.default(DEFAULT_KEY_FILE) })
      .parse(values);
    return {
      keyFiles: [{ id: "default", name: "API key", path: old.keyFile }],
    };
  },
});
