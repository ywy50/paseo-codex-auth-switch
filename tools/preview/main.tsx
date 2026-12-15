import { suppressUnanchoredCopy } from "../../client/web";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import contribute from "../../client/controls";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Sidebar, CodexApiScreen } from "../../index.client";
import { hostProps } from "./theme";
import { demoSpending } from "./settings";
import { spending } from "../../shared/spending";
import { SettingsScreen } from "../../client/settings-screen";
import { choose, state, keyFiles } from "../../shared/rpc";

const key = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
  >
    <circle cx="16" cy="8" r="5" />
    <path d="m12.5 11.5-9 9H1v-3l3-3h3v-3l2-2" />
  </svg>
);
let button: any;
let render = () => {};
let mode = "regular";
const agent = {
  id: "demo-session",
  workspaceId: "demo-workspace",
  provider: "codex",
  status: "idle",
};
const stop = contribute({
  rpc: async (contract: any, input: any) => {
    if (contract === spending) return demoSpending();
    if (contract === keyFiles)
      return [
        { id: "default", name: "Personal" },
        { id: "work", name: "Work" },
      ];
    if (contract === state) return { [agent.id]: mode };
    if (contract === choose) {
      mode = input.mode;
      return { ok: true };
    }
    return { ok: true };
  },
  paseo: {
    agents: {
      list: async () => ({
        subscription: {
          subscribe: (hooks: any) => {
            hooks.snapshot({
              entries: [{ agent }],
              pageInfo: { hasMore: false },
            });
          },
        },
      }),
    },
  },
  addComposerPill: (input: any) => {
    button = input.button;
    render();
    return {
      update: (next: any) => {
        button = next;
        render();
      },
      remove() {},
    };
  },
  addHeaderButton: () => ({ update() {}, remove() {} }),
} as any);
window.addEventListener("pagehide", stop);
Object.assign(window, { suppressUnanchoredCopy });
function App() {
  const [open, setOpen] = useState(false);
  const [, setRevision] = useState(0);
  render = () => setRevision((n) => n + 1);
  const [view, setView] = useState(
    new URLSearchParams(location.search).get("view") || "picker",
  );
  const settings = view === "settings";
  return (
    <main className="frame">
      <header>
        <span className="brand">{key} Codex Auth Switch</span>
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
              <CodexApiScreen
                {...hostProps}
                params={{}}
              />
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
                <div className="pill-anchor">
                  {open && button ? (
                    <div role="menu" className="menu">
                      {button.behavior.items.map((item: any) => (
                        <button
                          role="menuitem"
                          key={item.id}
                          disabled={item.disabled}
                          onClick={async () => {
                            await item.behavior.onPress();
                            setOpen(false);
                          }}
                        >
                          <span className="check">
                            {item.icon === "CircleCheck" ? "●" : "○"}
                          </span>
                          {item.title}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <button
                    aria-label="Codex authentication"
                    className="pill"
                    onClick={() => setOpen((v) => !v)}
                  >
                    {key}
                    {button?.label || "Loading…"}
                    <span className="chevron">⌃</span>
                  </button>
                </div>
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
  </QueryClientProvider>,
);
