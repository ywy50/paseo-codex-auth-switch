import React from "react";
export function Icon({
  name,
  size = 16,
  color = "currentColor",
}: {
  name: string;
  size?: number;
  color?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      data-icon={name}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {name === "Plus" ? <path d="M12 5v14M5 12h14"/> : name === "KeyRound" ? (
        <>
          <circle cx="16" cy="8" r="5" />
          <path d="m12.5 11.5-9 9H1v-3l3-3h3v-3l2-2" />
        </>
      ) : name === "ChevronUp" ? (
        <path d="m6 15 6-6 6 6" />
      ) : name === "Wallet" ? (
        <path d="M20 8V5H5a2 2 0 0 0 0 4h16v11H5a2 2 0 0 1-2-2V7m18 5h-5v5h5" />
      ) : (
        <>
          <circle cx="12" cy="12" r="10" />
          {name === "CircleCheck" && <path d="m8 12 3 3 5-6" />}
        </>
      )}
    </svg>
  );
}
export function SidebarRow({
  icon,
  onPress,
  active,
}: {
  icon: string;
  onPress: () => void;
  active?: boolean;
}) {
  return (
    <button
      aria-label="Codex API keys"
      className={active ? "sidebar-row active" : "sidebar-row"}
      onClick={onPress}
    >
      <Icon name={icon} /> Codex API keys
    </button>
  );
}

export function SettingsCard({ children }: React.PropsWithChildren) {
  return <div className="settings-card">{children}</div>;
}
export function SettingsSection({
  title,
  children,
}: React.PropsWithChildren<{ title: string }>) {
  return (
    <section className="native-section">
      <strong>{title}</strong>
      {children}
    </section>
  );
}
export function SettingsRow({
  label,
  hint,
  children,
}: React.PropsWithChildren<{ label: string; hint?: string }>) {
  return (
    <div className="native-row">
      <div>
        <strong>{label}</strong>
        {hint && <small>{hint}</small>}
      </div>
      {children}
    </div>
  );
}
export function SettingsInput({
  label,
  hint,
  initialValue,
  placeholder,
  onChangeText,
}: {
  label: string;
  hint?: string;
  initialValue?: string;
  placeholder?: string;
  onChangeText: (s: string) => void;
}) {
  return (
    <SettingsRow label={label} hint={hint}>
      <input
        aria-label={label}
        defaultValue={initialValue}
        placeholder={placeholder}
        onChange={(e) => onChangeText(e.target.value)}
      />
    </SettingsRow>
  );
}

export function SettingsSelect({
  label,
  value,
  options,
  onValueChange,
}: {
  label: string;
  value: string;
  options: { label: string; value: string }[];
  onValueChange(value: string): void;
}) {
  return (
    <SettingsRow label={label}>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </SettingsRow>
  );
}
export { ScrollView } from "react-native";

export function ComposerPill({title,label,onPress}:any) {
  return <button className="pill" aria-label={title} onClick={onPress}>{label}</button>
}
export function Toggle({title,value,onValueChange}:any) {
  return <button aria-pressed={value} onClick={()=>onValueChange({value:!value})}>{title}</button>
}
export function Select({title,value,options,onValueChange}:any) {
  return <SettingsSelect label={title} value={value} options={options} onValueChange={value=>onValueChange({value})}/>
}
