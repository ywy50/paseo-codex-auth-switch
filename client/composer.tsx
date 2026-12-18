import React from "react";
import { useComposer, usePaseo, useRpc } from "@getpaseo/plugin/client";
import { Select, Toggle } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import {
  profile,
  controlId,
  route,
  speed,
  serviceTier,
  tiers,
} from "../shared/composer";
import { selectSpeed } from "../shared/rpc";

export function HarnessControls() {
  const composer = useComposer();
  const { provider, metadata } = composer.agent;
  if (
    composer.context !== "agent" ||
    (profile(provider ?? "")?.harness !== "opencode" &&
      (provider !== "opencode" || !metadata[route]))
  )
    return null;
  return <OpenCodeControls />;
}

function OpenCodeControls() {
  const composer = useComposer();
  const paseo = usePaseo();
  const save = useRpc(selectSpeed);
  const { model, metadata, mode, thinking } = composer.agent;
  const id = metadata[controlId];
  const tier = serviceTier(metadata[speed]);
  const native = !!profile(composer.agent.provider ?? "");
  const { data } = useQuery({
    enabled: !native,
    queryKey: ["codex-auth-models", id],
    queryFn: async () =>
      (await paseo.providers.listModels("codex")).models ?? [],
    staleTime: 300000,
    retry: false,
  });
  const choices = data?.filter((m) => /^gpt-[a-zA-Z0-9._-]+$/.test(m.id));
  const active = choices?.find((m) => "openai/" + m.id === model);
  const efforts = active?.thinkingOptions;
  return (
    <>
      {!native && active && choices && (
        <Select
          title="OpenAI model"
          icon="Cpu"
          value={active.id}
          options={choices.map((m) => ({ value: m.id, label: m.label }))}
          onValueChange={({ value }) => composer.setModel("openai/" + value)}
        />
      )}
      {!native && efforts?.length ? (
        <Select
          title="Reasoning effort"
          icon="Brain"
          value={thinking ?? active?.defaultThinkingOptionId ?? ""}
          options={efforts.map((e) => ({
            value: e.id,
            label: e.label ?? e.id,
          }))}
          onValueChange={({ value }) => composer.setThinking(value)}
        />
      ) : null}
      {model?.startsWith("openai/") && typeof id === "string" && (
        <Select
          title="Select speed"
          icon="Zap"
          value={tier}
          options={tiers}
          onValueChange={async ({ value }) => {
            await save({ id, tier: value });
            try {
              await composer.setMetadata({ [speed]: value });
            } catch (error) {
              await save({ id, tier });
              throw error;
            }
          }}
        />
      )}
      {(mode === "build" || mode === "plan" || !mode) && (
        <Toggle
          title="Toggle plan mode"
          icon="ListTodo"
          value={mode === "plan"}
          onValueChange={({ value }) =>
            composer.setMode(value ? "plan" : "build")
          }
        />
      )}
    </>
  );
}
