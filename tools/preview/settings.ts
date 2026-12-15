import { useState,useEffect } from "react";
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
    if(contract.name==="codex-auth.choose"){selected=(input as any).mode; for(const notify of listeners)notify();return {ok:true}}
    if (contract.name === "codex-auth.spending") return demoSpending();
    if (contract.name === "codex-auth.set-cycle-spend") {
      const row = demo.keys.find(key => key.id === input.keyId)!;
      const amount = input.amount!;
      row.lifetimeUsd += amount - row.cycleUsd;
      row.cycleUsd = amount;
      row.remainingUsd = Math.max(0, row.allowanceUsd - amount);
      return {ok: true};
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
          path: "~/.secrets/work-codexapi",
          budget: { allowanceUsd: 50, billingDay: 1, timeZone: "UTC" },
        },
      ],
    }),
  );
  useEffect(() => {
    const update = (event: Event) => setValues(definition.schema.parse((event as CustomEvent).detail));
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
      setValues(next);
      return true;
    },
  };
}
let selected="regular";
const listeners=new Set<()=>void>();
export function useAgent(_:string,select:any){return select({provider:"codex",status:"idle"})}
export function useSubscription(contract:any,input:any,receive:any){
 useEffect(()=>{
  if(contract.name!=="codex-auth.picker")return;
  const notify=()=>{
    const keys=demo.keys.map(({id,name})=>({id,name}));
    const selectedId=selected==="api"?"default":selected.slice(4);
    receive({selected,keys:input.labelOnly?keys.filter(key=>key.id===selectedId):keys,single:keys.length===1,invalid:false});
  };
  listeners.add(notify);notify();
  return ()=>{listeners.delete(notify)};
 },[contract]);
 return {status:"live"};
}
