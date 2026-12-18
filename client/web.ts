import React from "react";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
export function draftStorage() {
  if (Platform.OS !== "web") return;
  try {
    return globalThis.sessionStorage;
  } catch {
    return;
  }
}

type BrowserElement = HTMLElement;

type Menu = {
  surface: BrowserElement;
  overlay: BrowserElement;
  restore?: () => void;
};
const openMenus = new Map<string, Set<Menu>>();

function reconcile(menus: Set<Menu>) {
  const measured = [...menus].map((menu) => ({
    menu,
    rect: menu.surface.getBoundingClientRect(),
  }));
  const atViewportOrigin = ({ x, y }: { x: number; y: number }) =>
    x >= 0 && x <= 20 && y >= 0 && y <= 20;
  const hasAnchoredCopy = measured.some(
    ({ rect }) => rect.width > 0 && rect.height > 0 && !atViewportOrigin(rect)
  );
  for (const { menu, rect } of measured) {
    if (
      hasAnchoredCopy &&
      rect.width > 0 &&
      rect.height > 0 &&
      atViewportOrigin(rect)
    ) {
      if (!menu.restore) {
        const { opacity } = menu.overlay.style;
        const { inert } = menu.overlay;
        menu.overlay.style.opacity = "0";
        menu.overlay.inert = true;
        menu.restore = () => {
          menu.overlay.style.opacity = opacity;
          menu.overlay.inert = inert;
        };
      }
    } else {
      menu.restore?.();
      menu.restore = undefined;
    }
  }
}

/** Paseo's imperative menu shares open state across mounts of the same composer. */
export function suppressUnanchoredCopy(
  agentId: string,
  icon: unknown
): () => void {
  if (Platform.OS !== "web" || !icon) return () => {};
  const surface = (icon as BrowserElement).closest?.<HTMLElement>(
    "[data-menu-surface='true']"
  );
  // Paseo's web menu portal contains one positioning wrapper above the surface.
  const holder = surface?.parentElement;
  const overlay = holder?.parentElement;
  if (!surface || !holder || !overlay) return () => {};
  const menus = openMenus.get(agentId) ?? new Set<Menu>();
  const menu: Menu = { surface, overlay };
  menus.add(menu);
  openMenus.set(agentId, menus);
  const observer = new MutationObserver(() => reconcile(menus));
  observer.observe(surface, { attributes: true, attributeFilter: ["style"] });
  observer.observe(holder, { attributes: true, attributeFilter: ["style"] });
  reconcile(menus);
  return () => {
    observer.disconnect();
    menus.delete(menu);
    menu.restore?.();
    if (menus.size) reconcile(menus);
    else openMenus.delete(agentId);
  };
}

export function resetFields(
  colors: PluginSurfaceProps["theme"]["colors"],
  date: string,
  time: string,
  update: (change: { day: string } | { time: string }) => void
) {
  if (Platform.OS !== "web") return null;
  const style = {
    padding: "6px 3px",
    borderRadius: 5,
    border: "1px solid " + colors.border,
    background: colors.surface2,
    color: colors.foreground,
  };
  return {
    date: React.createElement("input", {
      "aria-label": "Next monthly budget reset date",
      type: "date",
      value: date,
      style,
      onChange(event: React.ChangeEvent<HTMLInputElement>) {
        const value = event.currentTarget.value;
        if (value) update({ day: String(Number(value.slice(-2))) });
      },
    }),
    time: React.createElement("input", {
      "aria-label": "Billing cycle start time",
      type: "time",
      step: 60,
      value: time,
      style,
      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
        update({ time: event.currentTarget.value }),
    }),
  };
}
