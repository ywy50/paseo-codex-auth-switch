import { HarnessControls } from "./client/composer";
import React from "react";
import type {
  PluginClientContext,
  PluginScreenProps,
  PluginSidebarItemProps,
} from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { contributePicker } from "./client/picker";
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

export function CodexApiScreen(props: Omit<PluginScreenProps, "openScreen">) {
  return (
    <SpendingScreen key={props.host?.id} {...props}>
      {(usageForKey, heading) => (
        <SettingsScreen
          heading={heading}
          {...props}
          embedded
          usageForKey={usageForKey}
        />
      )}
    </SpendingScreen>
  );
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
  const stopControls = contributePicker(client);
  const stopComposer = client.addComposerItem({ id: "harness-controls", Component: HarnessControls });
  return () => {
    stopComposer();
    stopControls();
    stopSidebar();
    stopScreen();
    stopSettings();
  };
}
