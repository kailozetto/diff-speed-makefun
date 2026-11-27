// diff-speed entry v2: an exact, faster drop-in for makefun-diff 1.0.0.
//
// Same contract and same search as the reference (and as v1): lines
// cut after every "\n", the common prefix and suffix of lines kept,
// between them Myers's greedy frontier (furthest into the old text
// wins, a deletion wins a tie, no edge diagonal pruned, every snake
// followed to its end, the first path to reach both ends is the
// script), the same hunking with 3 lines of context. The answer is
// the reference's own, byte for byte; what changed is only the
// machinery:
//
//   - The frontier's rows live in one flat Int32Array (row d at
//     offset d(d+1)/2 + d), not one allocation per row, and the walk
//     back reads them there. The extra cell between rows is a guard
//     that is never written and so always reads 0 ("unreachable"):
//     the leftmost cell's deletion read and the rightmost cell's
//     insertion read land on guards, which is exactly the reference's
//     missing-predecessor case, so the row loop needs no edge cases.
//   - The search runs banded by an edit-count limit, doubled from
//     4096 until the end is reached: at most (limit + drift)/2
//     deletions and (limit - drift)/2 insertions are ever made
//     (drift = aLen - bLen). Every prefix of every path of at most
//     `limit` edits stays in that band, and a band cell's two
//     predecessors are always band cells of the row before, so the
//     values a banded pass computes are the reference's own; the
//     first limit that reaches the end has met the true edit count,
//     and its rows are the ones the walk back uses. Failed attempts
//     cost a quarter of the next one each, so the retries add about
//     a third to the final pass instead of a second full search.
//   - In the row loop the two predecessor reads slide: a cell's
//     insertion source is the next cell's deletion source, so each
//     cell loads the previous row once. The insertion bound is kept
//     as a running limit instead of recomputed per cell.
//   - The middles are views (subarray) into the interned id arrays,
//     not slices.
//   - Lines are interned by splitting on "\n" and keying a Map by
//     the pieces; a newline-less last line goes through a second Map
//     so it can never collide with the same piece's terminated line.
//     When the id space fits in 16 bits the middles are converted to
//     Uint16Array views, so the snake tests pull half the bytes
//     through the cache.

const KEEP = 0;
const DEL = 1;
const INS = 2;

/**
 * A text's lines and their interned ids, in one pass over the text.
 * The text is split at its newlines and the pieces are the Map keys:
 * every line but a text's last ends with "\n", so a piece names its
 * line — except that a last line without a newline would collide
 * with the same piece's terminated line, so those (at most one per
 * text) go through a second Map. The id arrays are Int32Array.
 */
function internedLines(text, ids, rawIds) {
  const parts = text.split('\n');
  const endsNl = text.length === 0 || text.endsWith('\n');
  const count = endsNl ? parts.length - 1 : parts.length;
  const lines = new Array(count);
  const lineIds = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const piece = parts[i];
    const raw = !endsNl && i === count - 1;
    lines[i] = raw ? piece : piece + '\n';
    const map = raw ? rawIds : ids;
    let id = map.get(piece);
    if (id === undefined) {
      id = ids.size + rawIds.size;
      map.set(piece, id);
    }
    lineIds[i] = id;
  }
  return { lines, lineIds };
}

/**
 * The edit runs of the middle slices, appended to kinds/counts.
 * A[aOff, aOff+aLen) and B[bOff, bOff+bLen) are the middles.
 * Mirrors the reference search exactly (see the header).
 */
function middleRuns(A, aOff, aLen, B, bOff, bLen, kinds, counts) {
  const aI = A.subarray(aOff, aOff + aLen);
  const bI = B.subarray(bOff, bOff + bLen);
  const drift = aLen - bLen;
  // Row 0: the opening snake, shared by every attempt.
  let x0 = 0;
  while (x0 < aLen && x0 < bLen && aI[x0] === bI[x0]) x0++;

  const maxLimit = aLen + bLen;
  let limit = 4096 < maxLimit ? 4096 : maxLimit;
  let buf = null;
  let endD = 0;
  let endK = 0;
  for (;;) {
    const need = (limit * (limit + 1)) / 2 + 2 * limit + 2;
    if (buf === null || buf.length < need) buf = new Int32Array(need);
    buf[0] = x0 + 1;
    if (x0 >= aLen && x0 >= bLen) {
      endD = 0;
      endK = 0;
      break;
    }
    const maxDel = Math.floor((limit + drift) / 2);
    const maxIns = Math.floor((limit - drift) / 2);
    let done = false;
    let off = 0; // offset of row d-1 at loop head; row d is at off + d + 1
    for (let d = 1; d <= limit && !done; d++) {
      const prevOff = off;
      off += d + 1;
      const pLo = d - maxIns > 0 ? d - maxIns : 0;
      const pHi = d < maxDel ? d : maxDel;
      let k = 2 * pLo - d;
      let klim = bLen + k + 2; // insertion valid iff raw < klim
      let rawDel = pLo >= 1 ? buf[prevOff + pLo - 1] : 0;
      let rawIns = buf[prevOff + pLo];
      let insIdx = prevOff + pLo + 1;
      let outIdx = off + pLo;
      for (let p = pLo; p <= pHi; p++) {
        let cx = -1;
        if (rawDel > 0 && rawDel <= aLen) cx = rawDel;
        if (rawIns > 0 && rawIns < klim && rawIns - 1 > cx) cx = rawIns - 1;
        if (cx >= 0) {
          let cy = cx - k;
          while (cx < aLen && cy < bLen && aI[cx] === bI[cy]) {
            cx++;
            cy++;
          }
          buf[outIdx] = cx + 1;
          if (cx >= aLen && cy >= bLen) {
            endD = d;
            endK = k;
            done = true;
            break;
          }
        } else {
          buf[outIdx] = 0;
        }
        rawDel = rawIns;
        rawIns = buf[insIdx++];
        outIdx++;
        k += 2;
        klim += 2;
      }
    }
    if (done) break;
    // limit == maxLimit is the unbanded search, which always reaches
    // the end, so this point is only met with limit < maxLimit.
    limit = Math.min(maxLimit, limit * 2);
  }
  // Walk the winning path back from (endD, endK), re-making the forward
  // pass's choices from the stored rows; the segments come out reversed.
  const segKinds = [];
  const segCounts = [];
  let bx = buf[(endD * (endD + 1)) / 2 + endD + (endK + endD) / 2] - 1;
  let bk = endK;
  for (let d = endD; d >= 1; d--) {
    const prevOff = ((d - 1) * d) / 2 + (d - 1);
    const p = (bk + d) / 2;
    let canDel = false;
    let xDel = 0;
    if (p >= 1) {
      const raw = buf[prevOff + p - 1];
      if (raw > 0 && raw - 1 < aLen) {
        canDel = true;
        xDel = raw;
      }
    }
    let canIns = false;
    let xIns = 0;
    if (p < d) {
      const raw = buf[prevOff + p];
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
  const rawIds = new Map();
  const a = internedLines(input.old, ids, rawIds);
  const b = internedLines(input.new, ids, rawIds);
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
  const aLen = n - suffix - prefix;
  const bLen = m - suffix - prefix;
  if (aLen > 0 || bLen > 0) {
    if (aLen === 0 || bLen === 0) {
      // One side empty: the script is all insertions or all deletions.
      if (aLen > 0) {
        kinds.push(DEL);
        counts.push(aLen);
      } else {
        kinds.push(INS);
        counts.push(bLen);
      }
    } else if (ids.size + rawIds.size <= 65536) {
      // The middles as Uint16 views: half the bytes for the search's
      // snake tests to pull through the cache. Same ids, same search.
      middleRuns(Uint16Array.from(aIds), prefix, aLen, Uint16Array.from(bIds), prefix, bLen, kinds, counts);
    } else {
      middleRuns(aIds, prefix, aLen, bIds, prefix, bLen, kinds, counts);
    }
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
