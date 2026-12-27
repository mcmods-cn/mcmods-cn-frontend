// One SVG path per shade, even on the 16 × 16 tiles. A dot leaves the base visible.
export function Pixels({ rows, palette }: { rows: string[]; palette: string[] }) {
  const paths = palette.map(() => "");
  rows.forEach((row, y) => {
    for (const run of row.matchAll(/(\d)\1*/g)) {
      const width = run[0].length;
      paths[Number(run[1])] += `M${run.index} ${y}h${width}v1h-${width}z`;
    }
  });
  return paths.map((d, index) => d && <path key={index} fill={palette[index]} d={d} />);
}
