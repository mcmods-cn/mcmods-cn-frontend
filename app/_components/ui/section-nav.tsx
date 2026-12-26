"use client";

import { Children, type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { IconButton } from "./icon-button";
import { useSlidingIndicator } from "./use-sliding-indicator";

type Props = {
  label: string;
  previous: string;
  next: string;
  active: string;
  children: ReactNode;
};

// Equal tracks snap to whole items. The links remain available to native
// navigation, including keyboard focus, touch scrolling and new tabs.
export function SectionNav({ label, previous, next, active, children }: Props) {
  const track = useRef<HTMLDivElement>(null);
  useSlidingIndicator(track, active, Children.count(children));
  const [edges, setEdges] = useState({ start: true, end: true });
  const overflow = !edges.start || !edges.end;

  function measure() {
    const row = track.current;
    if (!row) return;
    const start = row.scrollLeft <= 1;
    const end = row.scrollWidth - row.clientWidth - row.scrollLeft <= 1;
    setEdges(current => current.start === start && current.end === end ? current : { start, end });
  }

  useLayoutEffect(() => {
    const row = track.current;
    if (!row) return;
    function align() {
      if (!row?.clientWidth) return;
      const selected = row.querySelector<HTMLElement>('[aria-current="page"], [aria-pressed="true"]');
      if (selected && (selected.offsetLeft < row.scrollLeft + 4 ||
        selected.offsetLeft + selected.offsetWidth > row.scrollLeft + row.clientWidth - 4)) {
        row.scrollLeft = selected.offsetLeft - 4;
      }
      measure();
    }
    align();
    const observer = new ResizeObserver(align);
    observer.observe(row);
    return () => observer.disconnect();
  }, [active, label, overflow]);

  function step(direction: number) {
    const row = track.current;
    if (row) row.scrollLeft += direction * row.clientWidth;
  }

  return <nav aria-label={label} className="section-nav">
    {overflow && <IconButton icon="left" label={previous} disabled={edges.start} onClick={() => step(-1)} />}
    <div ref={track} className="section-track" style={{ "--item-count": Children.count(children) } as CSSProperties}
      onScroll={measure}
      onFocus={event => {
        const row = event.currentTarget;
        const item = event.target;
        if (item.offsetLeft < row.scrollLeft || item.offsetLeft + item.offsetWidth > row.scrollLeft + row.clientWidth) {
          row.scrollLeft = item.offsetLeft - 4;
        }
      }}
      onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const items = [...event.currentTarget.querySelectorAll<HTMLElement>("a[href], button:enabled")];
        const index = items.indexOf(event.target as HTMLElement);
        const destination = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: items.length - 1 }[event.key];
        if (destination === undefined) return;
        event.preventDefault();
        items[(destination + items.length) % items.length]?.focus({ preventScroll: true });
      }}>{children}</div>
    {overflow && <IconButton icon="right" label={next} disabled={edges.end} onClick={() => step(1)} />}
  </nav>;
}
