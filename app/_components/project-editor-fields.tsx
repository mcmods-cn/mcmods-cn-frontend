import { cloneElement, isValidElement, useId, type ReactNode } from "react";

export function FormSection({
  headingId,
  field,
  title,
  description,
  children,
}: {
  headingId?: string;
  field?: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section data-field={field} className="editor-section surface mb-5 min-w-0 p-4 sm:p-5">
      <h2 id={headingId} className="text-xl font-bold">{title}</h2>
      {description ? <p id={headingId && headingId + "-hint"} className="mt-1 max-w-4xl text-sm leading-6 text-[var(--muted)]">{description}</p> : null}
      <div className="mt-4 grid grid-cols-1 gap-4">{children}</div>
    </section>
  );
}

export function Field({
  label,
  hint,
  error,
  required = false,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const description = hint || error ? (
    <span id={id} className={error ? "editor-error" : "block text-xs leading-5 text-[var(--muted)]"}>
      {error || hint}
    </span>
  ) : null;
  const heading = (
    <span id={id + "-label"} className="block text-sm font-semibold">
      {label}
      {required ? <span aria-hidden="true" className="ml-1 text-[var(--red)]">*</span> : null}
    </span>
  );
  if (
    isValidElement<{ "aria-describedby"?: string; "aria-invalid"?: boolean; "aria-labelledby"?: string }>(children) &&
    typeof children.type === "string" &&
    ["input", "textarea", "select"].includes(children.type)
  ) {
    const ids = [children.props["aria-describedby"], description && id].filter(Boolean).join(" ");
    return (
      <label className="grid min-w-0 content-start gap-2">
        {heading}
        {cloneElement(children, { "aria-labelledby": children.props["aria-labelledby"] ?? id + "-label",
          "aria-describedby": ids || undefined, ...(error ? { "aria-invalid": true } : {}) })}
        {description}
      </label>
    );
  }
  return (
    <fieldset className="min-w-0" aria-describedby={description ? id : undefined}>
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
