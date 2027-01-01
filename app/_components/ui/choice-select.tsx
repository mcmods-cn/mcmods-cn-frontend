"use client";

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "./icon";
import { Popover, usePopover } from "./popover";

type Option = { value: string; label: string };

// A select-only combobox. The trigger keeps DOM focus while the active
// descendant moves, so Tab exits the field and Escape preserves the value.
export function ChoiceSelect({ label, name, value, options, onChange, disabled }: {
  label: string;
  name: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const { open, pin, close, rootProps, triggerProps, id: listId } = usePopover({ enabled: !disabled, previewOnHover: false });
  const [cursor, setCursor] = useState(value);
  const search = useRef({ time: 0, text: "" });
  const list = useRef<HTMLDivElement>(null);
  const selected = options.find(option => option.value === value);
  const active = Math.max(0, options.findIndex(option => option.value === cursor));
  const [above, setAbove] = useState(false);

  function show(index: number) {
    const rect = triggerProps.ref.current?.getBoundingClientRect();
    setAbove(!!rect && innerHeight - rect.bottom < 280 && rect.top > innerHeight - rect.bottom);
    setCursor(options[index]?.value ?? value);
    pin();
  }

  useLayoutEffect(() => {
    if (!open || !list.current) return;
    const box = list.current;
    if (box.closest("dialog")) box.scrollIntoView({ block: "nearest" });
    const row = box.children[active] as HTMLElement | undefined;
    if (!row) return;
    const top = row.offsetTop - box.scrollTop;
    if (top < 4) box.scrollTop += top - 4;
    else if (top + row.offsetHeight > box.clientHeight - 4) box.scrollTop += top + row.offsetHeight - box.clientHeight + 4;
  }, [open, active]);

  function choose(next: string) {
    close(true);
    onChange(next);
  }

  function keyboard(event: KeyboardEvent<HTMLButtonElement>) {
    const key = event.key;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (key === "Enter" || key === " ") {
      if (!open) return; // Native button activation opens the list.
      event.preventDefault();
      choose(options[active].value);
      return;
    }
    const last = options.length - 1;
    let index = open ? active : options.indexOf(selected ?? options[0]);
    if (key === "ArrowDown") index = Math.min(last, index + 1);
    else if (key === "ArrowUp") index = Math.max(0, index - 1);
    else if (key === "Home") index = 0;
    else if (key === "End") index = last;
    else if (key.length === 1) {
      const now = Date.now();
      const text = (open && now - search.current.time < 650 ? search.current.text : "") + key.toLowerCase();
      search.current = { time: now, text };
      index = options.findIndex(option => option.label.toLowerCase().startsWith(text));
      if (index < 0) return;
    } else return;
    event.preventDefault();
    show(index);
  }

  return <div {...rootProps} className="relative grid min-w-0 gap-1">
    <label htmlFor={id}>{label}</label>
    <button {...triggerProps} id={id} name={name} value={value} type="button" role="combobox"
      aria-expanded={open} aria-controls={open ? listId : undefined} aria-haspopup="listbox" aria-activedescendant={open ? listId + "-" + active : undefined}
      disabled={disabled || !options.length} className="field focus-ring flex min-h-[var(--field-height)] items-center justify-between gap-2 text-left"
      onKeyDown={keyboard} onClick={() => open ? close() : show(options.indexOf(selected ?? options[0]))}>
      <span className="min-w-0 truncate">{selected?.label ?? value}</span>
      <Icon name={open ? "up" : "down"} size={16} className="shrink-0 text-[var(--muted)]" />
    </button>
    <Popover open={open} aria-hidden={!open} className={above ? "top-auto bottom-[calc(var(--field-height)+0.5rem)] w-full origin-bottom-left pt-0" : "w-full"}>
      <div ref={list} role="listbox" aria-label={label} id={listId}
        className="focus-scroll relative grid max-h-[min(15rem,36dvh)] grid-cols-1 gap-1 overflow-y-auto overscroll-contain p-1">
        {options.map((option, index) => <button key={option.value} id={listId + "-" + index}
          type="button" role="option" aria-selected={option.value === value} tabIndex={-1}
          className={`flex min-h-[var(--target)] items-center justify-between gap-1 rounded-lg px-2 text-left text-sm wrap-anywhere hover:bg-[var(--panel-subtle)] ${active === index ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent)] forced-colors:underline" : ""}`}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(option.value)}>
          {option.label}
          {option.value === value && <Icon name="check" size={16} className="shrink-0" />}
        </button>)}
      </div>
    </Popover>
  </div>;
}
