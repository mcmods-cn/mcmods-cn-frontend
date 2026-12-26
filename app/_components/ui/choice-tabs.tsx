"use client";

import { useId, useRef, type ReactNode } from "react";
import { Icon, type IconName } from "./icon";

type Choice<T extends string> = { value: T; label: string; icon?: IconName };

// Keep both panel IDs available to assistive technology. Only mount the
// selected content so hidden form fields cannot participate in validation.
export function ChoiceTabs<T extends string>({ label, variant, options, value, onChange, disabled, children }: {
  label: string;
  variant: "segmented" | "underline";
  options: readonly [Choice<T>, Choice<T>];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  return <>
    <div className="choice-tabs" role="tablist" aria-label={label} data-variant={variant}
      data-second={options[1].value === value}>
      {options.map((option, index) => (
        <button type="button" key={option.value} role="tab" id={id + "-tab-" + index}
          ref={node => { buttons.current[index] = node; }}
          aria-controls={id + "-panel-" + index} aria-selected={option.value === value}
          tabIndex={option.value === value ? 0 : -1} disabled={disabled}
          onClick={() => { if (option.value !== value) onChange(option.value); }}
          onKeyDown={event => {
            const next = { ArrowLeft: 1 - index, ArrowRight: 1 - index, Home: 0, End: 1 }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            buttons.current[next]?.focus();
            if (options[next].value !== value) onChange(options[next].value);
          }}>
          {option.icon && <Icon name={option.icon} className="shrink-0" />}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
    {options.map((option, index) => (
      <div key={option.value} role="tabpanel" id={id + "-panel-" + index}
        aria-labelledby={id + "-tab-" + index} hidden={option.value !== value}>
        {option.value === value && children}
      </div>
    ))}
  </>;
}
