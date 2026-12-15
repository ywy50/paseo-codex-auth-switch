import React from "react";
export function SidebarRow({
  onPress,
  active,
}: {
  onPress: () => void;
  active?: boolean;
}) {
  return (
    <button
      aria-label="Codex API keys"
      className={active ? "sidebar-row active" : "sidebar-row"}
      onClick={onPress}
    >
      ◈ Codex API keys
    </button>
  );
}

export function Icon({ name }: { name: string }) {
  return <span aria-hidden="true">{name === "CircleCheck" ? "●" : "○"}</span>;
}

export function SettingsCard({ children }: React.PropsWithChildren) {
  return <div className="settings-card">{children}</div>;
}
export function SettingsSection({ title, children }: React.PropsWithChildren<{ title: string }>) {
  return <section className="native-section"><strong>{title}</strong>{children}</section>;
}
export function SettingsRow({ label, hint, children }: React.PropsWithChildren<{label: string; hint?: string}>) {
  return <div className="native-row"><div><strong>{label}</strong>{hint && <small>{hint}</small>}</div>{children}</div>;
}
export function SettingsInput({ label, hint, initialValue, placeholder, onChangeText }: {label: string; hint?: string; initialValue?: string; placeholder?: string; onChangeText: (s:string)=>void}) {
  return <SettingsRow label={label} hint={hint}><input aria-label={label} defaultValue={initialValue} placeholder={placeholder} onChange={e=>onChangeText(e.target.value)} /></SettingsRow>;
}

export function SettingsSelect({label, value, options, onValueChange}: { label: string; value: string; options: {label: string; value: string}[]; onValueChange(value: string): void }) {
  return <SettingsRow label={label}><select aria-label={label} value={value} onChange={e => onValueChange(e.target.value)}>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></SettingsRow>;
}
export {ScrollView} from "react-native";
export function ComposerPill({label,title,onPress}:any){
 return <button className="pill" aria-label={title} onClick={onPress}>⚿ {label} <span className="chevron">⌃</span></button>;
}
