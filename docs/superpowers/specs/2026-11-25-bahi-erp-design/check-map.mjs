// Checks this design for internal consistency. Run: node check-map.mjs
import { readFileSync } from 'node:fs';
const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const list = (c) => c.split(' ').filter(Boolean);
const mods = new Map(
  read('01-foundation.md').split('\n').filter((l) => /^\| [PATSMHI]\d+ \|/.test(l))
    .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))
    .map(([code, , , reads, sends]) => [code, [...list(reads), ...list(sends)]]),
);
const level = { P: 0, A: 1, S: 2, T: 3, M: 3, H: 3, I: 4 };
const errs = [];
if (mods.size !== 49) errs.push(`expected 49 modules, found ${mods.size}`);
for (const [code, targets] of mods) {
  for (const t of targets) {
    if (!mods.has(t)) errs.push(`${code} points to unknown module ${t}`);
    else if (code !== 'P7' && level[t[0]] > level[code[0]]) errs.push(`${code} depends upward on ${t}`);
  }
}
const part2 = read('02-modules.md');
for (const c of mods.keys()) if (!part2.includes(`### ${c} `)) errs.push(`02-modules.md has no section for ${c}`);
// Worked example (part 3, section 3)
const eq = (a, b, what) => { if (a !== b) errs.push(`${what}: ${a} is not ${b}`); };
const unit = (60 * 1020 + 10000) / 50;
const stock = 40 * 1020 + 10 * unit;
const profit = 100000 + stock - (100000 + 2000 + 10000);
eq(unit, 1424, 'unit cost');
eq(stock, 55040, 'closing stock');
eq(profit, 43040, 'profit');
eq(100000 - 40 * unit, profit, 'margin from cost layers');
eq(500000 - 2000 + 118000 - 118000 + stock + (9900 + 9900 - 18000), 500000 + profit + 11600 + 200, 'balance sheet');
console.log(errs.length ? errs.join('\n') : `ok: ${mods.size} modules, worked example balances`);
process.exit(errs.length ? 1 : 0);
