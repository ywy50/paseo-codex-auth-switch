import React, { useLayoutEffect, useRef } from "react";
import { View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { PluginButtonIconProps } from "@getpaseo/plugin/client";
import { suppressUnanchoredCopy } from "./web";

function RegularIcon({
  checked,
  ...props
}: PluginButtonIconProps & { checked: boolean }) {
  const marker = useRef<View>(null);
  const agentId = props.context === "agent" ? props.agentId : null;
  useLayoutEffect(() => {
    if (agentId) return suppressUnanchoredCopy(agentId, marker.current);
  }, [agentId]);
  return (
    <View ref={marker} collapsable={false}>
      <Icon
        name={checked ? "CircleCheck" : "Circle"}
        size={props.size}
        color={props.color}
      />
    </View>
  );
}

export const RegularLoginIcon = (props: PluginButtonIconProps) => (
  <RegularIcon {...props} checked={false} />
);
export const SelectedRegularLoginIcon = (props: PluginButtonIconProps) => (
  <RegularIcon {...props} checked />
);
