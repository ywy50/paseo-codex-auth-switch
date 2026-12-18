import { draftStorage, resetFields } from "./web";
import React, { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { cycleWindow, localDateString } from "../shared/cycles";
import { setCycleSpend } from "../shared/spending";
import { useRpc, useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsInput, SettingsRow, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { preferences, harnessOptions, defaultKeyFiles, type KeyFile } from "../shared/settings";

type Draft = KeyFile & { spend?: string; amount: string; day: string; time: string; zone: string };
const draft = ({newChatDefault, ...key}: KeyFile): Draft => ({
  ...(newChatDefault ? {newChatDefault} : {}),
  ...key,
  amount:
    key.budget.allowanceUsd === null ? "" : String(key.budget.allowanceUsd),
  time: key.budget.billingTime ?? "00:00",
  day: String(key.budget.billingDay),
  zone: key.budget.timeZone,
});


function nextResetDate(key: Draft) {
  const day = Number(key.day);
  if (key.time && !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(key.time)) return "";
  if (!Number.isInteger(day) || day < 1 || day > 31) return "";
  try {
    const { end } = cycleWindow(Date.now(), {
      ...key.budget, billingDay: day, billingTime: key.time || "00:00", timeZone: key.zone,
    });
    return localDateString(end, key.zone);
  } catch {
    return "";
  }
}

function ResetSchedule({ entry, colors, update }: {
  entry: Draft;
  colors: PluginSurfaceProps["theme"]["colors"];
  update: (change: { day: string } | { time: string }) => void;
}) {
  const date = nextResetDate(entry);
  const fields = resetFields(colors, date, entry.time, update);
  if (!fields) return <>
    <SettingsInput label="Monthly budget reset day" hint={"Next reset: " + date} initialValue={entry.day} onChangeText={day => update({ day })} />
    <SettingsInput label="Start time (24-hour HH:MM)" initialValue={entry.time} onChangeText={time => update({ time })} />
  </>;
  return <SettingsRow label="Next monthly budget reset">
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
      {fields.date}
      <Text style={{ color: colors.foreground, fontSize: 13 }}>at</Text>
      {fields.time}
    </View>
  </SettingsRow>;
}

function KeyActions({ dangerColor, name, disabled, remove, buttonStyle, buttonText }: {
  dangerColor: string; name: string; disabled: boolean; remove: () => void;
  buttonStyle: React.ComponentProps<typeof Pressable>["style"];
  buttonText: React.ComponentProps<typeof Text>["style"];
}) {
  const [confirming, setConfirming] = useState(false);
  return <View style={{ gap: 8, maxWidth: "100%" }}>
    {confirming && <Text style={buttonText}>Remove {name} from the session picker?</Text>}
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {confirming && <Pressable accessibilityRole="button" style={buttonStyle} onPress={() => setConfirming(false)}><Text style={buttonText}>Cancel</Text></Pressable>}
      <Pressable accessibilityRole="button" disabled={disabled} style={buttonStyle} onPress={() => confirming ? remove() : setConfirming(true)}>
        <Text style={[buttonText, { color: dangerColor }]}>{confirming ? "Confirm removal" : "Remove key from picker"}</Text>
      </Pressable>
    </View>
  </View>;
}

let supportedZones: string[] | undefined;
function ZonePicker({ value, select, colors }: { value: string; select: (zone: string) => void; colors: PluginSurfaceProps["theme"]["colors"] }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [local]=useState(()=>Intl.DateTimeFormat().resolvedOptions().timeZone);
  const zones = React.useMemo(() => {
    if (!open) return [];
    supportedZones ??= (Intl as typeof Intl & {
      supportedValuesOf?: (key: "timeZone") => string[];
    }).supportedValuesOf?.("timeZone") ?? [];
    return [...new Set([local, value, "UTC", ...supportedZones])];
  }, [local, open, value]);
  const matches = React.useMemo(() => {
    const query = search.trim();
    if (!query) return zones.slice(0, 8);
    const needle = query.toLowerCase().replaceAll("_", " ");
    const matches: string[] = [];
    const includes = (zone: string) => zone.toLowerCase().replaceAll("_", " ").includes(needle);
    for (const zone of zones) {
      if (includes(zone)) matches.push(zone);
      if (matches.length === 8) return matches;
    }
    try {
      const zone = new Intl.DateTimeFormat("en", { timeZone: query }).resolvedOptions().timeZone;
      if (includes(zone) && !matches.includes(zone)) matches.push(zone);
    } catch { /* Partial search. */ }
    return matches;
  }, [zones, search]);
  const label = { color: colors.foreground, fontSize: 13 };
  const border = { borderWidth: 1, borderColor: colors.border, borderRadius: 6 };
  return <SettingsRow label="Billing cycle time zone">
    <View style={{ width: 228, maxWidth: "100%", gap: 4 }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
        style={[border, { padding: 8 }]} onPress={() => { setSearch(""); setOpen(!open); }}>
        <Text style={label}>{value} {open ? "▴" : "▾"}</Text>
      </Pressable>
      {open && <View style={[border, { padding: 6, gap: 4 }]}>
        <TextInput autoFocus accessibilityLabel="Find time zone" placeholder="Search city or region"
          placeholderTextColor={colors.foregroundMuted} value={search} onChangeText={setSearch}
          style={[label, { backgroundColor: colors.surface2, borderRadius: 4, padding: 8 }]} />
        {matches.map(zone => <Pressable key={zone} accessibilityRole="button"
          accessibilityState={{ selected: zone === value }} style={[border, { padding: 8 }]}
          onPress={() => { select(zone); setOpen(false); }}>
          <Text style={label}>{zone === value ? "✓ " : "Use "}{zone}</Text>
          {zone === local && <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>Device time zone</Text>}
        </Pressable>)}
        {!matches.length && <Text style={label}>No matching time zones</Text>}
      </View>}
    </View>
  </SettingsRow>;
}

type PendingSettings = { keys: Draft[]; editing: string | null; base: string };
const pendingSettings = new Map<string, PendingSettings>();

// Unfinished fields are valid drafts, including empty names and paths.
// Ignore incompatible storage shapes before rendering the editor.
function readPending(cacheKey: string): PendingSettings | undefined {
  try {
    const value = JSON.parse(draftStorage()?.getItem(cacheKey) || "null");
    if (typeof value?.base !== "string" ||
        !(value.editing === null || typeof value.editing === "string") ||
        !Array.isArray(value.keys) ||
        !value.keys.every((key: Draft) =>
          key && key.budget && typeof key.budget === "object" &&
          [key.id, key.name, key.path, key.amount, key.day, key.time, key.zone].every(v => typeof v === "string") &&
          (key.spend === undefined || typeof key.spend === "string"))) return;
    return value;
  } catch {
    return;
  }
}

export function SettingsScreen({ host, theme, layout, embedded, heading, usageForKey }: PluginSurfaceProps & { heading?: React.ReactNode; embedded?: boolean; usageForKey?: (id: string, editing: boolean, spend: string | undefined, onSpend: (value: string) => void) => React.ReactNode }) {
  const colors = theme.colors;
  const buttonStyle = {
    paddingVertical: 6,
    paddingHorizontal: 12,
    alignSelf: "flex-start" as const,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 6,
  };
  const buttonText = { color: colors.foreground, fontSize: 13, fontWeight: "400" as const };
  const actionRow = { flexDirection: "row" as const, flexWrap: "wrap" as const, alignItems: "center" as const, gap: 8 };
  const correct = useRpc(setCycleSpend);
  const queries = useQueryClient();
  const [applying, setApplying] = useState(false);
  const [failure, setFailure] = useState("");
  const settings = useSettings(preferences);
  const [keys, setKeys] = useState<Draft[]>(() => defaultKeyFiles.map(draft));
  const [editing, setEditing] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(null), 3000);
    return () => clearTimeout(timer);
  }, [saved]);
  const current =
    settings.status === "ready" ? settings.values.keyFiles : undefined;
  const cacheKey = "codex-auth:draft:" + (host?.id ?? "preview");
  const base = React.useMemo(()=>JSON.stringify(current),[current]);
  const savedDraft=React.useMemo(()=>JSON.stringify(current?.map(draft)),[current]);
  const [loaded, setLoaded] = useState("");
  const [cleanDraft, setCleanDraft] = useState<string>();
  const [original, setOriginal] = useState("");
  useEffect(() => {
    if (!current || loaded === cacheKey) return;
    const pending = pendingSettings.get(cacheKey) ?? readPending(cacheKey);
    setCleanDraft(savedDraft);
    setKeys(pending?.keys ?? current.map(draft));
    setEditing(pending?.editing ?? null);
    setOriginal(pending?.base ?? base);
    setLoaded(cacheKey);
  }, [current, loaded, cacheKey, base, savedDraft]);
  const draftText=React.useMemo(()=>JSON.stringify(keys),[keys]);
  // A remote save should update a clean form. Only a real local edit
  // should create a conflict or be written back as a pending draft.
  const dirty = loaded === cacheKey && draftText !== savedDraft &&
    (original === base || draftText !== cleanDraft);
  useEffect(() => {
    if (!current || loaded !== cacheKey || dirty || applying) return;
    setCleanDraft(savedDraft);
    if (original !== base) {
      setOriginal(base);
      if (draftText !== savedDraft) {
        setKeys(current.map(draft));
        setEditing(null);
      }
    }
  }, [current, loaded, cacheKey, dirty, applying, original, base, draftText, savedDraft]);
  function clearDraft() {
    pendingSettings.delete(cacheKey);
    try { draftStorage()?.removeItem(cacheKey); } catch {}
  }
  useEffect(() => {
    if (!dirty) return;
    const pending = { keys, editing, base: original };
    pendingSettings.set(cacheKey, pending);
    try { draftStorage()?.setItem(cacheKey, JSON.stringify(pending)); } catch {}
  }, [dirty, keys, editing, original, cacheKey]);
  useEffect(() => {
    if (loaded === cacheKey && !dirty) clearDraft();
  }, [dirty, loaded, cacheKey]);
  const validation = React.useMemo(()=>preferences.schema.safeParse({
    keyFiles: keys.map((key) => ({
      ...key,
      budget: {
        allowanceUsd: key.amount.trim() ? Number(key.amount) : null,
        billingTime: key.time,
        billingDay: Number(key.day),
        timeZone: key.zone,
      },
    })),
  }),[keys]);
  if (settings.status !== "ready")
    return (
      <Text style={{ color: colors.foreground }}>
        {settings.status === "loading" ? "Loading settings…" : settings.error}
      </Text>
    );
  function update(id: string, values: Partial<Draft>) {
    setKeys((previous) =>
      previous.map((key) => (key.id === id ? { ...key, ...values } : key)),
    );
    setSaved(null);
  }

  const invalidSpend = keys.some(key => key.spend !== undefined && (!/^\d+(?:\.\d+)?$/.test(key.spend.trim()) || !Number.isFinite(Number(key.spend))));
  const canSave = dirty && !applying && !settings.saving && !invalidSpend && validation.success && original === base;
  const saveControls = <>
      {invalidSpend && <Text style={buttonText}>Enter a nonnegative USD amount.</Text>}
      {!!failure && <Text style={buttonText}>{failure}</Text>}
      {!validation.success ? (
        <Text style={{ color: colors.statusWarning, fontSize: 13 }}>
          {validation.error.issues[0].message}
        </Text>
      ) : null}
      {settings.saveError ? (
        <Text style={{ color: colors.statusWarning, fontSize: 13 }}>
          {settings.saveError}
        </Text>
      ) : null}
      {dirty && original !== base && <Text style={buttonText}>Host settings changed. Discard this draft to reload.</Text>}
      {(<View style={[actionRow, {justifyContent: "flex-end", alignItems: "flex-end"}]}>
          <Pressable
            accessibilityRole="button"
            disabled={!dirty || applying || settings.saving}
            onPress={() => {
              clearDraft(); setFailure(""); setOriginal(base); if (current) setKeys(current.map(draft));
              setSaved(null);
              setEditing(null);
            }}
            style={[buttonStyle, { alignSelf: "flex-end" }]}
          >
            <Text style={buttonText}>Discard changes</Text>
          </Pressable>
          <View style={{alignItems: "center", gap: 4}}>
            {dirty && <Text accessibilityLiveRegion="polite" style={{color: colors.foregroundMuted, fontSize: 12}}>Unsaved changes</Text>}
          <Pressable
            accessibilityRole="button"
            disabled={!canSave}
            onPress={async () => {
              if (!validation.success || applying) return;
              setApplying(true);
              setFailure("");
              try {
                const next = validation.data.keyFiles;
                if (JSON.stringify(next) !== base) {
                  if (!await settings.save(validation.data, settings.revision)) return;
                  setOriginal(JSON.stringify(next));
                }
                for (const key of keys) {
                  if (key.spend === undefined) continue;
                  await correct({keyId: key.id, amount: Number(key.spend)});
                  setKeys(previous => previous.map(item => item.id === key.id ? {...item, spend: undefined} : item));
                }
                await queries.invalidateQueries({queryKey: ["codex-spending", host?.id]});
                clearDraft();
                setKeys(next.map(draft));
                setSaved(next.some(key => key.id === editing) ? editing : "removed:key");
                setEditing(null);
              } catch (error) {
                setFailure(error instanceof Error ? error.message : "Could not save changes.");
              } finally {
                setApplying(false);
              }
            }}
            style={[buttonStyle, { alignSelf: "center", backgroundColor: colors.foreground, opacity: canSave ? 1 : 0.45 }]}
          >
            <Text style={[buttonText, {color: colors.surface0}]}>
              {settings.saving || applying ? "Saving…" : "Save changes"}
            </Text>
          </Pressable>
          </View>
        </View>
      )}
  </>;
  const content = (
    <>
      {!embedded && <Text style={{ color: colors.foreground, fontSize: 20 }}>Key files and budgets</Text>}


      {dirty && !keys.some(key => key.id === editing) && saveControls}
      {keys.map((key) => {
        const controls = (
          <View style={[actionRow, { gap: 16 }, layout.compact && { flexWrap: "nowrap", gap: 8, justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 12 }]}>
              <Pressable aria-checked={!!key.newChatDefault} accessibilityRole="switch" accessibilityLabel={`Default for new chats: ${key.name || "New key file"}`}
                accessibilityState={{checked: !!key.newChatDefault, disabled: applying || settings.saving}}
                disabled={applying || settings.saving}
                onPress={() => {
                  setKeys(previous => previous.map(entry => {
                    if (entry.id === key.id && !entry.newChatDefault) return {newChatDefault: true, ...entry};
                    if (!entry.newChatDefault) return entry;
                    const {newChatDefault, ...remaining} = entry;
                    return remaining;
                  }));
                  setSaved(null);
                }}
                style={{flexDirection:"row", alignItems:"center", flexShrink:1, gap:8, minHeight:32}}>
                <Text style={{ color: colors.foregroundMuted, flexShrink:1, fontSize: 12, fontWeight: "400" }}>Default for new chats</Text>
                <View style={{width:34, height:20, borderRadius:10, padding:3, backgroundColor:key.newChatDefault ? colors.foreground : colors.foregroundMuted}}>
                  <View style={{width:14, height:14, borderRadius:7, backgroundColor:colors.surface0, alignSelf:key.newChatDefault ? "flex-end" : "flex-start"}}/>
                </View>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={`Edit key and budget for ${key.name}`} accessibilityState={{ expanded: editing === key.id }} style={[buttonStyle, { minWidth: 50, minHeight: 32, alignItems: "center", justifyContent: "center", alignSelf: "center" }]} onPress={() => setEditing(editing === key.id ? null : key.id)}>
                <Text style={buttonText}>{editing === key.id ? "Hide settings" : "Edit"}</Text>
              </Pressable>
              </View>
        );
        return (
        <SettingsCard key={key.id}>
            <SettingsRow label={key.name.trim() || "New key file"} hint={key.path || "Choose a file on the daemon host"}>
              {!layout.compact && controls}
            </SettingsRow>
            {layout.compact && controls}

            {usageForKey && <View style={{ paddingHorizontal: 14, paddingBottom: 12 }}>{usageForKey(key.id, editing === key.id, key.spend, spend => update(key.id, { spend }))}</View>}
          {saved === key.id && editing !== key.id && (
            <View style={{ flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 5, paddingRight: 16, paddingVertical: 8 }}>
              <Text aria-hidden style={{ color: colors.statusSuccess, opacity: 0.7, fontSize: 12 }}>✓</Text>
              <Text accessibilityLiveRegion="polite" style={{ color: colors.foregroundMuted, fontSize: 12 }}>Changes saved</Text>
            </View>
          )}
          {editing === key.id && (
            <View style={{ borderTopWidth: 1, borderColor: colors.border }}>
                  <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 }}>
                <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 14, fontWeight: "600" }}>Session authentication</Text>
              </View>
                  <SettingsInput label="Name in session picker" initialValue={key.name} onChangeText={(name) => update(key.id, { name })} />
                  <SettingsSelect label="Harness" value={key.harness ?? "codex"} options={harnessOptions}
                    onValueChange={harness => update(key.id, {harness})} />
                  <Text style={{color:colors.foregroundMuted,fontSize:12,paddingHorizontal:16}}>
                    {key.harness === "opencode"
                      ? "Select this key in a Codex chat. OpenCode asks you for approval in Auto-review mode. Plan is read-only."
                      : "The default key and harness apply to new Codex requests, including Paseo subagents."}
                  </Text>
                  <SettingsInput label="API key file on host" initialValue={key.path} onChangeText={(path) => update(key.id, { path })} />
              <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4, borderTopWidth: 1, borderColor: colors.border }}>
                <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 14, fontWeight: "600" }}>Budget and billing cycle</Text>
              </View>
                  <SettingsInput label="Monthly budget (USD)" placeholder="Optional" initialValue={key.amount} onChangeText={(amount) => update(key.id, { amount })} />
                  <ResetSchedule entry={key} colors={colors} update={change => update(key.id, change)} />
                  <ZonePicker value={key.zone} select={(zone) => update(key.id, { zone })} colors={colors} />

              <View style={[actionRow, { alignItems: "flex-end", paddingHorizontal: 16, paddingVertical: 12 }]}>
              <KeyActions dangerColor={colors.statusDanger} name={key.name.trim() || key.path || "this key"} disabled={settings.saving} buttonStyle={buttonStyle} buttonText={buttonText} remove={() => {
                setKeys(previous => previous.filter(candidate => candidate.id !== key.id));
                setSaved(null);
              }} />
                <View style={{ marginLeft: "auto", maxWidth: "100%", gap: 4 }}>{saveControls}</View>
              </View>
            </View>
          )}
        </SettingsCard>
        );
      })}
        <Pressable style={{ alignSelf: "flex-start" }} accessibilityRole="button" accessibilityLabel="How tracking works" accessibilityState={{ expanded: help }} hitSlop={8} onPress={() => setHelp(!help)}>
          <Text style={{ color: colors.foreground, fontSize: 13 }}>{help ? "▾" : "▸"}  How tracking works</Text>
        </Pressable>
      {help && (
        <View style={{ gap: 12 }}>
          {[
            ["What counts as spend?", "Paseo adds up the costs Codex reports for this key on this host. Usage in other apps, on other hosts, or in turns without a reported cost is missing from the total."],
            ["How much is left?", "Paseo subtracts recorded spend from the monthly budget you enter. If multiple keys share one organization budget, give each key its share."],
            ["When does the budget reset?", "Your budget resets in full on the day and time you choose. Unused budget doesn’t carry over. If you choose the 31st, a shorter month resets on its last day."],
            ["What does the default cover?", "New Codex chats on this host, including agents created by Claude through Paseo. Only one key can be the default. Switch it off and save to restore the host login for new chats. Existing chats keep their choice."],
            ["Which key does a session use?", "The file path is on the machine running Paseo’s daemon. Saving updates the session picker. A running session keeps its current credentials until you reopen it."],
            ["What if I remove a key?", "Paseo keeps its spending history. For sessions using that key, choose another key or ChatGPT login before reopening them."],
          ].map(([question, answer]) => (
            <View key={question} style={{ gap: 3 }}>
              <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>{question}</Text>
              <Text style={{ color: colors.foregroundMuted, fontSize: 13, lineHeight: 19 }}>{answer}</Text>
            </View>
          ))}
        </View>
      )}
      <View style={[actionRow, { justifyContent: "flex-end" }]}>
        {saved === "removed:key" && <Text accessibilityLiveRegion="polite" style={{ color: colors.foregroundMuted, fontSize: 12 }}>Saved</Text>}
        <Pressable
          accessibilityRole="button" accessibilityLabel="Add API key"
          disabled={settings.saving}
          onPress={() => {
            const id = `key-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
            setEditing(id);
            setKeys((previous) => [
              ...previous,
              draft({
                ...defaultKeyFiles[0],
                id,
                name: "",
                path: "",
              }),
            ]);
            setSaved(null);
          }}
          style={[buttonStyle, { minHeight: 40, paddingHorizontal: 16, justifyContent: "center", backgroundColor: colors.foreground, borderColor: colors.foreground }]}
        >
          <Text style={[buttonText, { color: colors.surface0 }]}>+ Add API key</Text>
        </Pressable>
      </View>
    </>
  );
  const column = { width: "100%" as const, maxWidth: 760, alignSelf: "center" as const, paddingHorizontal: layout.compact ? 16 : 24 };
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: colors.surface0 }}>
    <ScrollView style={{ flex: 1 }} contentContainerStyle={[column, { paddingVertical: 16, gap: 16 }]}>
      <View style={[actionRow, {columnGap: 10}]}>
        <Text accessibilityRole="header" style={{color: colors.foreground, fontSize: 15, fontWeight: "600"}}>API key files</Text>
        <Text style={{color: colors.foregroundMuted, fontSize: 13}}>Codex Auth Switch plugin</Text>

      </View>
      {heading}
      {content}
    </ScrollView>
  </View>;
}
