"use client";

import { useEffect, useId, useRef, useState, type ComponentProps } from "react";
import { useI18n } from "../../_lib/i18n-provider";
import { Icon } from "./icon";
import { IconButton } from "./icon-button";

type PasswordProps = Omit<ComponentProps<"input">, "type" | "className"> & {
  "data-mc-secret"?: boolean;
  visible: boolean;
  onToggle: () => void;
};

export function PasswordInput({ visible, onToggle, ...props }: PasswordProps) {
  const { t } = useI18n();
  return <div className="focus-group relative min-w-0">
    {props["data-mc-secret"] && <Icon name="lock" className="mc-field-icon" />}
    <input {...props} type={visible ? "text" : "password"} spellCheck={false} autoCapitalize="none"
      className="field block w-full pr-[calc(var(--target)+0.75rem)] [&::-ms-reveal]:hidden" />
    <IconButton data-mc-reveal={props["data-mc-secret"]} icon={visible ? "eye-off" : "eye"} label={t(visible ? "login.hidePassword" : "login.showPassword")}
      type="button" pressed={visible} controls={props.id} disabled={props.disabled} onClick={onToggle}
      className="absolute top-1/2 right-1 -translate-y-1/2" />
  </div>;
}

// Keep reveal state local to a single credential. Neither toggles nor copy
// actions write to the owning settings form or its dirty tracker.
export function SecretField({ label, id, ...props }: Omit<PasswordProps, "visible" | "onToggle"> & { label: string }) {
  const generated = useId();
  const fieldId = id ?? generated;
  const [visible, setVisible] = useState(false);
  const [filled, setFilled] = useState(Boolean(props.value));
  if (filled !== Boolean(props.value)) {
    setFilled(Boolean(props.value));
    if (!props.value) setVisible(false);
  }
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const form = input.current?.form;
    const reset = () => setVisible(false);
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, []);
  return <div className="grid min-w-0 content-start gap-1.5 text-sm font-medium">
    <label htmlFor={fieldId}>{label}</label>
    <PasswordInput autoComplete="new-password" {...props} ref={input} id={fieldId} visible={visible && !props.disabled}
      onToggle={() => setVisible(value => !value)} />
  </div>;
}
