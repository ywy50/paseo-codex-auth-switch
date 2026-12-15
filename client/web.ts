import { Platform } from "react-native";
export function draftStorage() {
  if (Platform.OS !== "web") return;
  try {
    return globalThis.sessionStorage;
  } catch {
    return;
  }
}
