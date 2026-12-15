// Lane layout for the commit graph. Commits come newest first in topological order (git log --topo-order).
// Every lane remembers the commit it is waiting for; a commit takes the lane that waits for it,
// its first parent continues that lane and further parents (merges) take other lanes.

export interface GraphCommit {
  hash: string;
  parents: string[];
}

export interface GraphRow {
  /** lane of this commit's dot */
  col: number;
  /** lanes that pass straight through this row */
  through: number[];
  /** lanes coming in from above that end at this dot (the commit's children) */
  into: number[];
  /** lanes leaving the dot downwards (towards the parents) */
  out: number[];
  /** lanes still open after this row (drawn under an expanded row) */
  after: number[];
}

export function layoutGraph(commits: GraphCommit[]): { rows: GraphRow[]; width: number } {
  const lanes: (string | null)[] = [];
  const rows: GraphRow[] = [];
  let width = 1;
  const free = () => {
    const i = lanes.indexOf(null);
    return i < 0 ? lanes.push(null) - 1 : i;
  };
  for (const c of commits) {
    const into: number[] = [];
    lanes.forEach((h, i) => h === c.hash && into.push(i));
    const col = into.length ? into[0] : free();
    for (const i of into) lanes[i] = null;
    const through = lanes.flatMap((h, i) => (h !== null && i !== col ? [i] : []));
    const out: number[] = [];
    c.parents.forEach((p, k) => {
      const waiting = lanes.indexOf(p);
      if (k === 0 && waiting < 0) {
        lanes[col] = p;
        out.push(col);
      } else if (waiting >= 0) {
        out.push(waiting); // parent already expected by another lane: join it
      } else {
        const i = free();
        lanes[i] = p;
        out.push(i);
      }
    });
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    width = Math.max(width, lanes.length, col + 1);
    rows.push({ col, through, into, out, after: lanes.flatMap((h, i) => (h !== null ? [i] : [])) });
  }
  return { rows, width };
}
