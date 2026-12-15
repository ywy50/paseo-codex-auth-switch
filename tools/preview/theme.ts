export const hostProps = {
  theme: {
    colors: {
      surface0: "#1b201e",
      surface1: "#232c26",
      surface2: "#343d38",
      border: "#414e46",
      foreground: "#e6ebe8",
      foregroundMuted: "#a4b4a9",
      accent: "#87d0a1",
      accentForeground: "#17271d",
      statusSuccess: "#87d0a1",
      statusWarning: "#ffc96b",
      statusDanger: "#ff9696",
    },
  },
  host: { id: "demo", label: "Demo host" },
  layout: {
    platform: "web" as const,
    compact: new URLSearchParams(location.search).has("compact"),
  },
  params: {},
};
