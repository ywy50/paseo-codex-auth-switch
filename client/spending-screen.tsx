import React, { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import {spendingChanged} from "../shared/rpc";
import { useSubscription,useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { spending, newCycle, usd, type SpendingState } from "../shared/spending";

export function SpendingScreen({
  theme,
  host,
  params,
  children,
}: Omit<PluginScreenProps,"openScreen"> & { children: (usageForKey: (id: string, editing: boolean, spend: string | undefined, onSpend: (value: string) => void) => React.ReactNode, heading: React.ReactNode) => React.ReactNode }) {
  const colors = theme.colors;
  const read = useRpc(spending),
    reset = useRpc(newCycle),
    queryClient = useQueryClient();
  const [details, setDetails] = useState<Record<string, boolean>>({});
  const [confirm, setConfirm] = useState<string | null>(null);
  const stream=useSubscription(spendingChanged,{},()=>{
    void queryClient.invalidateQueries({queryKey:["codex-spending", host?.id]});
  });
  const query = useQuery({
    queryKey: ["codex-spending", host?.id, params.agentId],
    queryFn: () => read({agentId:params.agentId}),
    refetchInterval: query=>{
      if(stream.status==="error"||stream.status==="closed")return 30000;
      const rows=query.state.data?.keys;
      if(!rows?.length)return false;
      const end=rows.reduce((min,row)=>Math.min(min,Date.parse(row.resetsAt)),Infinity);
      return Math.max(1000,Math.min(2147483647,end-Date.now()+100));
    },
  });
  const byId=React.useMemo(()=>new Map(query.data?.keys.map(key=>[key.id,key])),[query.data?.keys]);
  const change = useMutation({
    mutationFn: (keyId: string) => reset({ keyId }),
    onSuccess: async () => {
      setConfirm(null);
      await queryClient.invalidateQueries({ queryKey: ["codex-spending", host?.id] });
    },
  });
  const action = {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 6,
    alignSelf: "flex-start" as const,
  };
  const actionText = { color: colors.foreground, fontSize: 13 };
  const muted = { color: colors.foregroundMuted, fontSize: 13, lineHeight: 18 };
  function renderUsage(key: SpendingState["keys"][number], editing: boolean, spend: string | undefined, onSpend: (value: string) => void) {
    const waiting = !key.measuredCycle && (!key.firstTrackedAt || key.missingSamples > 0);
    const percent = !waiting && key.allowanceUsd !== null && key.allowanceUsd > 0 ? 100 * key.cycleUsd / key.allowanceUsd : null;
    const stats = [
      [editing ? "Current cycle spend (USD)" : "Recorded spend this cycle", waiting ? "—" : usd(key.cycleUsd)],
      ["Monthly allowance", key.allowanceUsd === null ? "Not set" : usd(key.allowanceUsd)],
      ...(key.remainingUsd !== null && !waiting ? [["Budget left (estimate)", "≤ " + usd(key.remainingUsd)]] : []),
    ];
    return (
      <View style={{ gap: 8, paddingTop: 8 }}>
        <View style={{ flexDirection: "row", gap: 12 }}>
          {stats.map(([label, value], index) => <View key={label} style={{flex: 1, gap: 3}}>
            <Text style={{color: colors.foregroundMuted, fontSize: 12}}>{label}</Text>
            <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              {editing && index === 0 ? <>
                <TextInput accessibilityLabel="Current cycle spend (USD)" keyboardType="decimal-pad"
                  style={[actionText, { backgroundColor: colors.surface2, borderRadius: 5, paddingHorizontal: 8, paddingVertical: 5, width: 100, maxWidth: "100%" }]}
                  value={spend ?? String(key.cycleUsd)}
                  onChangeText={onSpend} />

              </> : <Text style={{color: colors.foreground, fontSize: 14, fontWeight: "600"}}>{value}</Text>}
            </View>
          </View>)}
        </View>
        {waiting && <Text style={muted}>{key.firstTrackedAt ? "Waiting for a measurable turn" : "No tracked turns yet"}</Text>}
        {percent !== null && <View style={{gap: 4}}>
          <View style={{flexDirection: "row", justifyContent: "space-between"}}>
            <Text style={actionText}>Monthly usage</Text>
            <Text style={actionText}>{Math.round(percent)}% used</Text>
          </View>
          <View accessibilityRole="progressbar" accessibilityLabel="Monthly usage" accessibilityValue={{min: 0, max: 100, now: Math.min(100, percent), text: Math.round(percent) + "% used"}} style={{height: 6, borderRadius: 3, backgroundColor: colors.surface2, overflow: "hidden"}}>
            <View style={{height: "100%", borderRadius: 3, width: `${Math.min(100, percent)}%`, backgroundColor: percent > 90 ? colors.statusDanger : percent >= 70 ? colors.statusWarning : colors.foregroundMuted}} />
          </View>
        </View>}
        <Pressable accessibilityRole="button" accessibilityLabel="Tracking details" accessibilityState={{ expanded: details[key.id] === true }} hitSlop={8} style={{ alignSelf: "flex-start" }} onPress={() => setDetails((current) => ({ ...current, [key.id]: current[key.id] !== true }))}>
          <Text style={{ color: colors.foreground, fontSize: 13 }}>{details[key.id] === true ? "▾" : "▸"}  Tracking details{key.missingSamples > 0 ? ` · ${key.missingSamples} turn${key.missingSamples === 1 ? "" : "s"} without a cost` : ""}</Text>
        </Pressable>
        {details[key.id] === true ? (
          <View style={{ gap: 4 }}>
            <Text style={muted}>All time: {usd(key.lifetimeUsd)} recorded</Text>
            <Text style={muted}>Cycle started {new Date(key.cycleStartsAt).toLocaleString()}. Next rollover {new Date(key.resetsAt).toLocaleString()}.</Text>
            {key.firstTrackedAt ? (
              <Text style={muted}>
                First recorded result:{" "}
                {new Date(key.firstTrackedAt).toLocaleString()}.
              </Text>
            ) : (
              <Text style={muted}>
                No API results recorded yet. Open Edit to enter your provider’s total.
              </Text>
            )}
            {key.missingSamples > 0 ? (
              <Text style={[muted, { color: colors.statusWarning }]}>
                {key.missingSamples} result(s) this cycle could not be costed
                safely. The first result after resuming or resetting a provider
                counter establishes a baseline; following changes are counted.
              </Text>
            ) : null}
          </View>
        ) : null}
        {editing && spend === undefined && (
          <View style={{ marginTop: 4 }}>
            {confirm === key.id ? (
              <View style={{ gap: 8 }}>
                <Text style={[muted, { color: colors.foreground }]}>
                  Set this cycle’s recorded spend to zero now? History and session
                  totals are kept. The next scheduled monthly rollover stays the
                  same. Turns finishing after this reset count in the new cycle.
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={change.isPending}
                    onPress={() => change.mutate(key.id)}
                    style={action}
                  >
                    <Text style={actionText}>
                      Confirm new cycle
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setConfirm(null)}
                    style={action}
                  >
                    <Text style={actionText}>Cancel</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                disabled={change.isPending}
                accessibilityLabel={`Start new cycle for ${key.name}`}
                onPress={() => setConfirm(key.id)}
                style={action}
              >
                <Text style={actionText}>
                  Reset cycle spend now
                </Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
    );
  }
  const heading = <>
      <Text style={muted}>Codex may omit dollar costs. Enter spend manually when needed. Check OpenAI billing for actual charges.</Text>
        {params.agentId ? (
          <Text style={{ color: colors.foreground, fontSize: 13 }}>
            This session: {usd(query.data?.sessions[params.agentId] ?? 0)}{" "}
            recorded API spend
          </Text>
        ) : null}
      {query.isPending ? (
        <Text style={muted}>Loading spending…</Text>
      ) : null}
      {query.error ? (
        <Text style={{ color: colors.statusDanger, fontSize: 13 }}>
          {query.error.message}
        </Text>
      ) : null}
      {change.error ? (
        <Text style={{ color: colors.statusDanger, fontSize: 13 }}>
          {change.error.message}
        </Text>
      ) : null}
  </>;
  return children((id, editing, spend, onSpend) => {
    const key = byId.get(id);
    return key ? renderUsage(key, editing, spend, onSpend) : null;
  }, heading);
}
