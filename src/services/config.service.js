import { runCommands } from '../cisco/sshClient.js';
import { getTarget } from '../cisco/context.js';
import * as journal from './journal.service.js';

const VOLATILE = [
  /^Building configuration/i,
  /^Current configuration\s*:/i,
  /^Using \d+ out of \d+ bytes/i,
  /^! Last configuration change/i,
  /^! NVRAM config last updated/i,
  /^! No configuration change since last restart/i,
  /^!\s*$/,
  /^ntp clock-period/i,
];

const normalize = (text) =>
  text
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() && !VOLATILE.some((re) => re.test(l.trim())));

const sectionOf = (lines, idx) => {
  for (let k = idx; k >= 0; k--) if (!/^\s/.test(lines[k])) return lines[k];
  return '';
};

// a = startup, b = running. "-" : seulement dans la startup, "+" : seulement dans la running.
export function diffLines(a, b) {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length;
  let eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
  }
  const x = a.slice(s, ea);
  const y = b.slice(s, eb);
  const ops = [];

  if (x.length * y.length > 4_000_000) {
    const sy = new Set(y);
    const sx = new Set(x);
    x.forEach((t, i) => !sy.has(t) && ops.push({ type: '-', text: t, idx: s + i }));
    y.forEach((t, j) => !sx.has(t) && ops.push({ type: '+', text: t, idx: s + j }));
  } else {
    const n = x.length;
    const m = y.length;
    const w = m + 1;
    const dp = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] =
          x[i] === y[j]
            ? dp[(i + 1) * w + j + 1] + 1
            : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (x[i] === y[j]) {
        i++;
        j++;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
        ops.push({ type: '-', text: x[i], idx: s + i });
        i++;
      } else {
        ops.push({ type: '+', text: y[j], idx: s + j });
        j++;
      }
    }
    while (i < n) ops.push({ type: '-', text: x[i], idx: s + i++ });
    while (j < m) ops.push({ type: '+', text: y[j], idx: s + j++ });
  }

  return ops.map(({ type, text, idx }) => ({
    type,
    text: text.trim(),
    section: /^\s/.test(text) ? sectionOf(type === '-' ? a : b, idx).trim() : '',
  }));
}

export async function getConfigDiff() {
  const [run, start] = await runCommands(
    getTarget(),
    ['show running-config', 'show startup-config'],
    { timeoutMs: 30000 },
  );
  const changes = diffLines(normalize(start.output), normalize(run.output));
  return { dirty: changes.length > 0, changes };
}

export async function saveConfig(username) {
  const target = getTarget();
  await runCommands(target, ['write memory'], { timeoutMs: 45000 });
  const { dirty } = await getConfigDiff();
  await journal.log('config_saved', { user: username, host: target.host });
  return { saved: true, dirty };
}