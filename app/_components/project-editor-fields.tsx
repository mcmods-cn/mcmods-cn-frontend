import { cloneElement, isValidElement, useId, type ReactNode } from "react";

export function FormSection({
  field,
  title,
  description,
  children,
}: {
  field?: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section data-field={field} className="mb-6 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5">
      <h2 className="text-xl font-black">{title}</h2>
      {description ? <p className="mt-1 max-w-4xl text-sm leading-6 text-[var(--muted)]">{description}</p> : null}
      <div className="mt-4 grid gap-4">{children}</div>
    </section>
  );
}

export function Field({
  label,
  hint,
  required = false,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const description = hint ? (
    <span id={id} className="mt-1.5 block text-xs leading-5 text-[var(--muted)]">
      {hint}
    </span>
  ) : null;
  const heading = (
    <span className="mb-1.5 block text-sm font-black">
      {label}
      {required ? <span className="ml-1 text-[var(--red)]">*</span> : null}
    </span>
  );
  if (
    isValidElement<{ "aria-describedby"?: string }>(children) &&
    typeof children.type === "string" &&
    ["input", "textarea", "select"].includes(children.type)
  ) {
    const ids = [children.props["aria-describedby"], hint && id].filter(Boolean).join(" ");
    return (
      <label className="block min-w-0">
        {heading}
        {cloneElement(children, { "aria-describedby": ids || undefined })}
        {description}
      </label>
    );
  }
  return (
    <fieldset className="min-w-0" aria-describedby={hint ? id : undefined}>
      <legend>{heading}</legend>
      {children}
      {description}
    </fieldset>
  );
}

export function SelectField<T extends string>({
  label,
  value,
  options,
  optionLabel,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly T[];
  optionLabel: (value: T) => string;
  onChange: (value: T) => void;
}) {
  return (
    <Field label={label}>
      <select className="field" value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => (
          <option key={option} value={option}>
            {optionLabel(option)}
          </option>
        ))}
      </select>
    </Field>
  );
}
