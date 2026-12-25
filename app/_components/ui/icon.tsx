// One adapter for the owned 24-unit stroke set. Use the control's accessible name.
const paths = {
  menu: "M4 6h16M4 12h16M4 18h16",
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5",
  left: "m15 18-6-6 6-6",
  right: "m9 18 6-6-6-6",
  down: "m6 9 6 6 6-6",
  close: "m6 6 12 12M18 6 6 18",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
  moon: "M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z",
  globe: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18M12 3q-8 9 0 18 8-9 0-18Z",
  mail: "M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM3 7l9 6 9-6",
  bell: "M18 9a6 6 0 0 0-12 0c0 4-2 6-2 8h16c0-2-2-4-2-8ZM10 20a2.5 2.5 0 0 0 4 0",
  chat: "M21 11.5A8.5 8.5 0 0 1 12.5 20a10 10 0 0 1-4.5-1l-5 2 1.5-5A9 9 0 1 1 21 11.5ZM8 11.5h.01m4 0h.01m4 0h.01",
  user: "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2",
  bookmark: "M5 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-4-7 4Z",
  folder: "M2 6a2 2 0 0 1 2-2h6l3 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z",
  wallet: "M20 8H5a2 2 0 1 1 0-4h13v4M3 6v12q0 2 2 2h15V8M21 12h-5a2 2 0 0 0 0 4h5Z",
  cube: "m12 2 9 5v10l-9 5-9-5V7ZM3 7l9 5 9-5m-9 5v10",
  review: "M9 5H6a2 2 0 0 0-2 2v13q0 2 2 2h12q2 0 2-2V7q0-2-2-2h-3M9 2h6v5H9ZM8.5 14l2.5 2.5 5-5",
  shield: "M12 2q4 3 8 3v7q0 6-8 10-8-4-8-10V5q4 0 8-3ZM9 12l2 2 4-4",
  settings: "M3 6h4m4 0h10M3 12h10m4 0h4M3 18h3m4 0h11M11 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM17 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM10 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
  logout: "M10 3H5q-2 0-2 2v14q0 2 2 2h5M9 12h12m-5-5 5 5-5 5",
  copy: "M9 9h12v12H9ZM5 15H3V3h12v2",
  check: "m4 12 5 5L20 6",
  edit: "m4 16 13-13 4 4-13 13-5 1Zm10-10 4 4",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  plus: "M5 12h14M12 5v14",
  loader: "M21 12a9 9 0 1 1-9-9",
} as const;

export type IconName = keyof typeof paths;
export type IconSize = 16 | 18 | 20;

export function Icon({ name, size = 18, className }: { name: IconName; size?: IconSize; className?: string }) {
  return <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d={paths[name]} />
  </svg>;
}
