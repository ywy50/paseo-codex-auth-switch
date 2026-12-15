import React from "react";
import type {
  PluginClientContext,
  PluginScreenProps,
  PluginSidebarItemProps,
} from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import contributeControls from "./client/controls";
import { RegularLoginIcon, SelectedRegularLoginIcon } from "./client/menu-icon";
import { SettingsScreen } from "./client/settings-screen";
import { SpendingScreen } from "./client/spending-screen";

export function Sidebar({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Wallet"
      active={currentScreen?.screenId === "usage"}
      onPress={() => openScreen({ screenId: "usage" })}
    />
  );
}

export function CodexApiScreen(props: PluginScreenProps) {
  return <SpendingScreen {...props}>{(usageForKey, heading) => <SettingsScreen heading={heading} {...props} embedded usageForKey={usageForKey} />}</SpendingScreen>;
}

export default function contribute(client: PluginClientContext) {
  const stopSettings = client.addSettingsScreen({
    id: "credentials",
    title: "Codex Auth Switch",
    icon: "KeyRound",
    Component: (props) => <CodexApiScreen {...props} params={{}} />,
  });
  const stopScreen = client.addScreen({
    id: "usage",
    title: "Codex API keys",
    Component: CodexApiScreen,
  });
  const stopSidebar = client.addSidebarHeaderItem({
    id: "codex-api",
    title: "Codex API keys",
    Component: Sidebar,
  });
  const stopControls = contributeControls(client, { checked: SelectedRegularLoginIcon, unchecked: RegularLoginIcon });
  return () => {
    stopControls();
    stopSidebar();
    stopScreen();
    stopSettings();
  };
}
