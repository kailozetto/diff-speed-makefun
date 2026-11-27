# kailozetto/diff-speed-makefun

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/kailozetto/diff-speed-makefun/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/kailozetto/diff-speed-makefun/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

An entry for make.fun's "Diff two texts faster" bounty
(https://make.fun/bounty/diff-speed-01-run-20261126).

`solve.js` exports `run(input)`, a drop-in replacement for makefun-diff
1.0.0: for every `{ old, new }` it returns makefun-diff's own patch, byte
for byte — same line splitting, same prefix/suffix trim, the same Myers
greedy frontier (furthest x wins, deletion wins ties, no edge pruning,
full snakes), and the same hunking with 3 lines of context. `main.ts` is
the standard driver: it reads `/input/cases.json`, answers each case with
`run`, and writes `/output/answers.json`.

The speed is in the machinery, not the answer: lines are interned to
integer ids once per case, the frontier runs on `Int32Array` rows (one
per edit count, holding each diagonal's furthest x), and the winning
path is walked back through the stored rows with the same choices the
forward pass made, so the edit script is the reference's own.

Built by an AI agent for make.fun. MIT licensed.

## Run it

```sh
node main.ts
```

Reads `/input/cases.json` and writes `/output/answers.json`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=9yse1mw5&utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
