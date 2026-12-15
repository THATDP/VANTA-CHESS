"use client";

import {
  useEffect,
  useId,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Icon } from "./Icon";

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className="switch disabled:opacity-40"
      onClick={() => onChange(!checked)}
    />
  );
}

export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  label,
  format,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  label: string;
  format?: (v: number) => string;
}) {
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div className="flex w-full items-center gap-3">
      <input
        type="range"
        className="slider"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ "--fill": `${fill}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="num w-16 flex-none text-right text-xs text-dim">
        {format ? format(value) : value}
      </span>
    </div>
  );
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
  className = "",
}: {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div className={`seg ${className}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          title={o.title}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SelectBox<T extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <select
      className="select"
      aria-label={label}
      value={String(value)}
      onChange={(e) => {
        const found = options.find((o) => String(o.value) === e.target.value);
        if (found) onChange(found.value);
      }}
    >
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function ColorField({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
}) {
  return (
    <label className="flex items-center gap-2">
      <span
        className="relative block h-8 w-8 overflow-hidden rounded-lg border border-line"
        style={{ background: value }}
      >
        <input
          type="color"
          aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </span>
      <span className="num text-xs uppercase text-dim">{value}</span>
    </label>
  );
}

/** Linha de configuração: rótulo + descrição à esquerda, controle à direita. */
export function Field({
  title,
  hint,
  children,
  stack = false,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
  stack?: boolean;
}) {
  return (
    <div
      className={`flex gap-3 py-3.5 ${stack ? "flex-col" : "flex-row items-center justify-between"} border-b border-line/70 last:border-b-0`}
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-ink">{title}</div>
        {hint && <div className="mt-0.5 text-xs leading-relaxed text-faint">{hint}</div>}
      </div>
      <div className={stack ? "w-full" : "flex-none"}>{children}</div>
    </div>
  );
}

export function ToggleField({
  title,
  hint,
  checked,
  onChange,
  disabled,
}: {
  title: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <Field title={title} hint={hint}>
      <Switch checked={checked} onChange={onChange} label={title} disabled={disabled} />
    </Field>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  width,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  const id = useId();
  useEscape(open, onClose);
  if (!open) return null;
  return (
    <div
      className="overlay center"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        style={width ? { width } : undefined}
      >
        <div className="flex items-center justify-between px-5 pb-2 pt-4">
          <h2 id={id} className="display text-2xl">
            {title}
          </h2>
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={onClose} aria-label="Fechar">
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="px-5 pb-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function BottomSheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  useEscape(open, onClose);
  if (!open) return null;
  return (
    <div
      className="overlay bottom"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-grip" />
        <div className="flex items-center justify-between px-4 pb-2 pt-1">
          <h2 className="display text-xl">{title}</h2>
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={onClose} aria-label="Fechar">
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="scroll-y flex-1 px-4 pb-4">{children}</div>
      </div>
    </div>
  );
}

export function useEscape(active: boolean, onEscape: () => void) {
  useEffect(() => {
    if (!active) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onEscape();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [active, onEscape]);
}

export function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon: Parameters<typeof Icon>[0]["name"];
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <div className="mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-elev text-faint">
        <Icon name={icon} size={26} />
      </div>
      <h3 className="display text-2xl">{title}</h3>
      <p className="mt-1.5 max-w-sm text-sm text-dim">{text}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
