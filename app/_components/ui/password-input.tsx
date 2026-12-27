"use client";

import type { ComponentProps } from "react";
import { useI18n } from "../../_lib/i18n-provider";
import { IconButton } from "./icon-button";

type PasswordProps = Omit<ComponentProps<"input">, "type" | "className"> & {
  visible: boolean;
  onToggle: () => void;
};

export function PasswordInput({ visible, onToggle, ...props }: PasswordProps) {
  const { t } = useI18n();
  return <div className="focus-group relative min-w-0">
    <input {...props} type={visible ? "text" : "password"} spellCheck={false} autoCapitalize="none"
      className="field block w-full pr-[calc(var(--target)+0.75rem)] [&::-ms-reveal]:hidden" />
    <IconButton icon={visible ? "eye-off" : "eye"} label={t(visible ? "login.hidePassword" : "login.showPassword")}
      type="button" pressed={visible} controls={props.id} disabled={props.disabled} onClick={onToggle}
      className="absolute top-1/2 right-1 -translate-y-1/2" />
  </div>;
}
