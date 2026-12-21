import type { HTMLAttributes } from "react";

export function GlassPanel({ level = 1, className = "", ...rest }: HTMLAttributes<HTMLElement> & { level?: 1 | 2 }) {
  return <section className={`glass-${level} ${level === 1 ? "rounded-2xl" : "rounded-xl"} p-6 ${className}`} {...rest} />;
}
