import { AuthPill } from "../../client/picker";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Sidebar, CodexApiScreen } from "../../index.client";
import { hostProps } from "./theme";

function App() {
  const [Popover, setPopover] = useState<any>(null);
  const [view, setView] = useState(
    new URLSearchParams(location.search).get("view") || "picker"
  );
  const settings = view === "settings";
  return (
    <main className="frame">
      <header>
        <span className="brand">⚿ Codex Auth Switch</span>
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
                <div className="pill-anchor">
                  {Popover && (
                    <div className="menu">
                      <Popover {...hostProps} close={() => setPopover(null)} />
                    </div>
                  )}
                  <AuthPill
                    {...hostProps}
                    agentId="demo-session"
                    workspaceId="demo"
                    openPopover={(component) => setPopover(() => component)}
                  />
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
  </QueryClientProvider>
);
