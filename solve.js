// diff-speed entry: an exact, faster drop-in for makefun-diff 1.0.0.
//
// run(input) returns makefun-diff 1.0.0's patch of { old, new }, byte for
// byte, by the same rule its header states: lines cut after every "\n", the
// common prefix and suffix of lines kept, between them Myers's greedy
// frontier (the furthest point into the old text wins, a deletion wins a
// tie, no edge diagonal is pruned, every snake followed to its end, the
// first path to reach both ends is the script), and the same hunking with
// 3 lines of context. Nothing here approximates that search: the frontier
// below is the same recurrence, and the winning path is walked back with
// the same choices, so the script — and therefore the patch — is the
// reference's own.
//
// The speed comes from the machinery, not the answer: lines are interned
// to integer ids once per case, the frontier runs on Int32Arrays (one row
// per edit count d, indexed by (k + d) / 2, holding the furthest x after
// the snake, stored as x + 1 so a zero-filled row reads as unreachable),
// and the patch is assembled from the run list without re-walking the
// texts.

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** A text's lines and their interned ids, in one pass over the text. */
function internedLines(text, ids) {
  const lines = [];
  const lineIds = [];
  let start = 0;
  const len = text.length;
  while (start < len) {
    const nl = text.indexOf('\n', start);
    const end = nl === -1 ? len : nl + 1;
    const line = text.slice(start, end);
    lines.push(line);
    let id = ids.get(line);
    if (id === undefined) {
      id = ids.size;
      ids.set(line, id);
    }
    lineIds.push(id);
    start = end;
  }
  return { lines, lineIds };
}

/**
 * The edit runs of the middle slices (line-id views, indexed from 0),
 * appended to kinds/counts. Mirrors the reference search exactly.
 */
function middleRuns(aIds, bIds, kinds, counts) {
  const aLen = aIds.length;
  const bLen = bIds.length;
  // rows[d][(k + d) / 2] = (furthest x on diagonal k after d edits and the
  // snake that follows them) + 1; 0 where no d-edit path reaches there.
  const rows = [];
  let x = 0;
  while (x < aLen && x < bLen && aIds[x] === bIds[x]) x++;
  const row0 = new Int32Array(1);
  row0[0] = x + 1;
  rows.push(row0);
  let endD = 0;
  let endK = 0;
  let done = x >= aLen && x >= bLen;
  for (let d = 1; !done; d++) {
    const prev = rows[d - 1];
    const row = new Int32Array(d + 1);
    rows.push(row);
    for (let p = 0; p <= d; p++) {
      const k = 2 * p - d;
      // The furthest x either step reaches, before the snake: a deletion
      // from (d - 1, k - 1) lands on the predecessor's stored value (its
      // x + 1, plus the step), an insertion from (d - 1, k + 1) keeps the
      // predecessor's x. The reference takes the deletion on a tie, so
      // the choice is the maximum of the two, each when it is valid.
      let cx = -1;
      if (p >= 1) {
        const raw = prev[p - 1];
        if (raw > 0 && raw - 1 < aLen) cx = raw;
      }
      if (p < d) {
        const raw = prev[p];
        if (raw > 0 && raw - 2 - k < bLen && raw - 1 > cx) cx = raw - 1;
      }
      if (cx < 0) continue;
      let cy = cx - k;
      while (cx < aLen && cy < bLen && aIds[cx] === bIds[cy]) {
        cx++;
        cy++;
      }
      row[p] = cx + 1;
      if (cx >= aLen && cy >= bLen) {
        endD = d;
        endK = k;
        done = true;
        break;
      }
    }
  }
  // Walk the winning path back from (endD, endK), re-making the forward
  // pass's choices from the stored rows; the segments come out reversed.
  const segKinds = [];
  const segCounts = [];
  let bx = rows[endD][(endK + endD) / 2] - 1;
  let bk = endK;
  for (let d = endD; d >= 1; d--) {
    const prev = rows[d - 1];
    const p = (bk + d) / 2;
    let canDel = false;
    let xDel = 0;
    if (p >= 1) {
      const raw = prev[p - 1];
      if (raw > 0 && raw - 1 < aLen) {
        canDel = true;
        xDel = raw;
      }
    }
    let canIns = false;
    let xIns = 0;
    if (p < d) {
      const raw = prev[p];
      if (raw > 0 && raw - 2 - bk < bLen) {
        canIns = true;
        xIns = raw - 1;
      }
    }
    let editX;
    let kind;
    if (canDel && (!canIns || xDel >= xIns)) {
      editX = xDel;
      kind = DEL;
    } else {
      editX = xIns;
      kind = INS;
    }
    const snake = bx - editX;
    if (snake > 0) {
      segKinds.push(KEEP);
      segCounts.push(snake);
    }
    segKinds.push(kind);
    segCounts.push(1);
    bx = kind === DEL ? editX - 1 : editX;
    bk = kind === DEL ? bk - 1 : bk + 1;
  }
  if (bx > 0) {
    segKinds.push(KEEP);
    segCounts.push(bx);
  }
  for (let i = segKinds.length - 1; i >= 0; i--) {
    const kind = segKinds[i];
    const count = segCounts[i];
    const last = kinds.length - 1;
    if (last >= 0 && kinds[last] === kind) counts[last] += count;
    else {
      kinds.push(kind);
      counts.push(count);
    }
  }
}

/** A line as the patch writes it, with "%" after one that had no newline. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const ids = new Map();
  const a = internedLines(input.old, ids);
  const b = internedLines(input.new, ids);
  const n = a.lineIds.length;
  const m = b.lineIds.length;
  const aIds = a.lineIds;
  const bIds = b.lineIds;

  // The common prefix of lines, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;

  const kinds = [];
  const counts = [];
  if (prefix > 0) {
    kinds.push(KEEP);
    counts.push(prefix);
  }
  if (prefix + suffix < n || prefix + suffix < m) {
    middleRuns(
      Int32Array.from(aIds.slice(prefix, n - suffix)),
      Int32Array.from(bIds.slice(prefix, m - suffix)),
      kinds,
      counts,
    );
  }
  if (suffix > 0) {
    const last = kinds.length - 1;
    if (last >= 0 && kinds[last] === KEEP) counts[last] += suffix;
    else {
      kinds.push(KEEP);
      counts.push(suffix);
    }
  }

  // The change runs: stretches of deletions and insertions between kept
  // lines, each at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i];
    const count = counts[i];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DEL) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 6 kept lines apart share one.
  const CONTEXT = 3;
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const aLines = a.lines;
  const bLines = b.lines;
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aLines[at]));
  }
  return out.join('');
}
