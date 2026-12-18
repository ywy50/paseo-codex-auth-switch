import { HarnessControls } from "../../client/composer";
import { contributePicker } from "../../client/picker";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Sidebar, CodexApiScreen } from "../../index.client";
import { hostProps } from "./theme";
import { subscribe, rpc } from "./settings";
import { Icon } from "./ui";
import { suppressUnanchoredCopy } from "../../client/web";

Object.assign(window, { suppressUnanchoredCopy });
let AuthPill: any, button: any;
let render = () => {};
const stop = contributePicker({
  rpc,
  subscribe,
  addComposerPillItem({ Component }: any) {
    AuthPill = Component;
    return () => {};
  },
  addComposerPill(input: any) {
    if (button) throw Error("Duplicate composer registration");
    button = input.button;
    render();
    return {
      update(patch: any) {
        button = { ...button, ...patch };
        render();
      },
      remove() {
        button = null;
        render();
      },
    };
  },
} as any);
window.addEventListener("pagehide", stop);

function PreviewPill() {
  const [open, setOpen] = useState(false);
  const [, setRevision] = useState(0);
  render = () => setRevision((n) => n + 1);
  const menu = button?.behavior.kind === "menu";
  const Item = (
    <AuthPill {...hostProps} agentId="demo-session" workspaceId="demo" />
  );
  return (
    <div className="pill-anchor">
      {Item}
      {new URLSearchParams(location.search).has("routed") && <HarnessControls />}
      {new URLSearchParams(location.search).has("duplicate") && <>{Item}</>}
      {open && menu && (
        <div role="menu" className="menu">
          {button.behavior.items.map(
            ({ id, icon: Glyph, disabled, title, behavior }: any) => (
              <button
                role="menuitem"
                key={id}
                disabled={disabled}
                onClick={() => {
                  setOpen(false);
                  void behavior.onPress();
                }}
              >
                {typeof Glyph === "string" ? (
                  <Icon name={Glyph} />
                ) : (
                  Glyph && (
                    <Glyph
                      {...hostProps}
                      context="agent"
                      agentId="demo-session"
                      size={16}
                      color={hostProps.theme.colors.foregroundMuted}
                    />
                  )
                )}
                {title}
              </button>
            )
          )}
        </div>
      )}
      {button && (
        <button
          className="pill"
          aria-label={button.title}
          disabled={button.disabled}
          onClick={() =>
            menu ? setOpen((v) => !v) : button.behavior.onPress()
          }
        >
          <Icon name={button.icon} size={14} />
          <span>{button.label}</span>
          {menu && <Icon name="ChevronUp" size={12} />}
        </button>
      )}
    </div>
  );
}

function App() {
  const [view, setView] = useState(
    new URLSearchParams(location.search).get("view") || "picker"
  );
  const settings = view === "settings";
  return (
    <main className="frame">
      <header>
        <span className="brand">
          <Icon name="KeyRound" /> Codex Auth Switch
        </span>
        <span className="demo">UI preview · demo session</span>
      </header>
      <div className="demo-layout">
        <aside className="demo-sidebar">
          <div className="sidebar-title">Workspace</div>
          <Sidebar
            {...hostProps}
            currentScreen={
              view === "usage" ? { screenId: "usage", params: {} } : null
            }
            openScreen={() => setView("usage")}
            openPopover={() => {}}
          />
        </aside>
        <div className="demo-content">
          {view === "usage" ? (
            <section className="usage">
              <CodexApiScreen {...hostProps} params={{}} />
            </section>
          ) : settings ? (
            <section className="settings">
              <div className="section-title">Plugin settings</div>
              <CodexApiScreen {...hostProps} params={{}} />
            </section>
          ) : (
            <section className="session">
              <div className="chat-title">Codex session</div>
              <div className="message">
                Continue this conversation using your API key.
              </div>
              <div className="answer">
                Choose authentication for this session without starting a new
                conversation.
              </div>
              <div className="composer-area">
                <PreviewPill />
                <div className="composer">
                  <span>Message the agent…</span>
                  <div className="toolbar">
                    <span>＋</span>
                    <span>Codex model ⌄</span>
                    <span>Auto mode ⌄</span>
                    <span className="send">↑</span>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
      <footer>
        {settings
          ? "The key file stays on the daemon machine."
          : "One saved conversation. Choose ChatGPT login or API key."}
      </footer>
    </main>
  );
}
const queryClient = new QueryClient();
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <App />
  </QueryClientProvider>
);
