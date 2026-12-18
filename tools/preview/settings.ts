import { z } from "zod";
import { useState, useEffect } from "react";
const demo = {
  keys: [
    {
      id: "default",
      name: "Personal",
      path: "~/.secrets/paseo-codexapi",
      measuredCycle: true,
      lifetimeUsd: 72,
      cycleUsd: 38.5,
      allowanceUsd: 200,
      remainingUsd: 161.5,
      cycleStartsAt: "2026-12-07T16:00:00Z",
      resetsAt: "2027-01-07T16:00:00Z",
      firstTrackedAt: "2026-12-01T04:00:00Z",
      missingSamples: 1,
    },
    {
      id: "work",
      name: "Work",
      path: "~/.secrets/work-codexapi",
      measuredCycle: true,
      lifetimeUsd: 18,
      cycleUsd: 9.75,
      allowanceUsd: 50,
      remainingUsd: 40.25,
      cycleStartsAt: "2026-12-01T00:00:00Z",
      resetsAt: "2027-01-01T00:00:00Z",
      firstTrackedAt: "2026-12-01T04:00:00Z",
      missingSamples: 0,
    },
  ],
  sessions: { "demo-session": 6.2 },
  updatedAt: "2026-12-08T04:00:00Z",
};
export function demoSpending() {
  return structuredClone(demo);
}
export function useRpc(contract: { name: string }) {
  return async (input: { keyId?: string; amount?: number }) => {
    if(contract.name==="codex-auth.select-speed")return {ok:true};
    if (contract.name === "codex-auth.spending") return demoSpending();
    if (contract.name === "codex-auth.set-cycle-spend") {
      const row = demo.keys.find((key) => key.id === input.keyId)!;
      const amount = input.amount!;
      row.lifetimeUsd += amount - row.cycleUsd;
      row.cycleUsd = amount;
      row.remainingUsd = Math.max(0, row.allowanceUsd - amount);
      return { ok: true };
    }
    if (contract.name === "codex-auth.new-cycle") {
      const key = demo.keys.find((key) => key.id === input.keyId);
      if (key) {
        key.cycleUsd = 0;
        key.remainingUsd = key.allowanceUsd;
        key.missingSamples = 0;
        key.cycleStartsAt = new Date().toISOString();
      }
      return { ok: true };
    }
    throw Error("Unknown preview RPC");
  };
}
export function useSettings(definition: {
  schema: { parse: (value: unknown) => unknown };
}) {
  const [values, setValues] = useState(
    definition.schema.parse({
      keyFiles: [
        {
          id: "default",
          name: "Personal",
          path: "~/.secrets/paseo-codexapi",
          budget: {
            allowanceUsd: 200,
            billingDay: 8,
            timeZone: "Asia/Singapore",
          },
        },
        {
          id: "work",
          name: "Work",
          newChatDefault: true,
          path: "~/.secrets/work-codexapi",
          budget: { allowanceUsd: 50, billingDay: 1, timeZone: "UTC" },
        },
      ],
    })
  );
  useEffect(() => {
    const update = (event: Event) =>
      setValues(definition.schema.parse((event as CustomEvent).detail));
    window.addEventListener("preview-settings", update);
    return () => window.removeEventListener("preview-settings", update);
  }, [definition]);
  return {
    status: "ready",
    values,
    revision: "demo",
    saving: false,
    saveError: null,
    save: async (next: unknown) => {
      setValues(z.json().parse(next));
      return true;
    },
  };
}

export function useAgent(_: string, select: any) {
  const query = new URLSearchParams(location.search);
  return select({
    provider: query.get("provider") || "codex",
    metadata: query.has("routed") ? {"codex-auth.route":"work"} : {},
    status: query.get("status") || "idle",
  });
}
export function useSubscription(contract:any, input:any, send:any) {
  useEffect(()=>{if(contract.name==="codex-auth.picker")send({selected:"api:work",keys:[{id:"work",name:"Work"}]});},[]);
  return { status: "live" };
}

let selected = "regular";
const listeners = new Set<() => void>();
export function subscribe(contract: any, input: any, receive: any) {
  if (contract.name !== "codex-auth.picker")
    throw Error("Unexpected subscription");
  const notify = () =>
    receive({
      selected,
      keys: demo.keys.map(({ id, name }) => ({ id, name, ...(id==='work'?{harness:'opencode',inline:true}:{}) })),
      invalid: false,
    });
  listeners.add(notify);
  notify();
  return Object.assign(() => listeners.delete(notify), {
    ready: Promise.resolve(),
  });
}
export async function rpc(contract: any, input: any) {
  if(contract.name==="codex-auth.enable-profile")return {provider:"codex-auth-opencode-work",label:"OpenCode API · Work"};
  if (contract.name !== "codex-auth.choose") throw Error("Unexpected RPC");
  selected = input.mode;
  for (const notify of listeners) notify();
  return { ok: true };
}
export function useComposer(){
  const [agent,update]=useState({provider:"opencode",model:"openai/gpt-6.3-astra",mode:"build",thinking:"low",metadata:{"codex-auth.route":"work","codex-auth.controls":"test"}});
  return {context:"agent",agent,
    setMetadata:(patch:any)=>update(a=>({...a,metadata:{...a.metadata,...patch}})),
    setThinking:(thinking:string)=>update(a=>({...a,thinking})),
    setMode:(mode:string)=>update(a=>({...a,mode})),
    setModel:(model:string)=>update(a=>({...a,model}))};
}
export function usePaseo(){return {providers:{listModels:async()=>({models:[{id:"gpt-6.3-astra",label:"GPT-6.3-Astra",thinkingOptions:[{id:"low",label:"Low"},{id:"high",label:"High"}]}]})}}}
