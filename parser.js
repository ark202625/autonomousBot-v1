const fs = require('fs');
const ACTIONS = ['mineforward','dropinv','makecmd','delcmd','attack','follow','guard','skin','kill','look','help','ping','stop','afk','tp'];
const BY_LEN = [...ACTIONS].sort((a, b) => b.length - a.length);

class ShortcutStore {            // perm -> commands.json on disk, temp -> memory (temp wins)
  constructor(file) { this.file = file; this.temp = new Map(); this.perm = {}; try { this.perm = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {} }
  get(a) { a = a.toLowerCase(); return this.temp.has(a) ? this.temp.get(a) : this.perm[a]; }
  set(scope, a, cmd) { if (scope === 'perm') { this.perm[a] = cmd; this.temp.delete(a); this.save(); } else this.temp.set(a, cmd); }
  del(a) { a = a.toLowerCase(); const had = this.temp.delete(a) | (a in this.perm); if (a in this.perm) { delete this.perm[a]; this.save(); } return !!had; }
  save() { try { const t = this.file + '.tmp'; fs.writeFileSync(t, JSON.stringify(this.perm, null, 2)); fs.renameSync(t, this.file); } catch {} }
}

// "*pixi afk!11" -> {bot:'pixi', body:'afk!11'}   "!all ping" -> {bot:'all'}   "!kill x" -> {bot:null (default bot)}
function parseLine(line) {
  line = String(line).trim(); let m;
  if (line[0] === '*') { m = /^\*(\S+)\s+([\s\S]+)$/.exec(line); return m ? { bot: m[1].toLowerCase(), body: m[2].trim() } : null; }
  if (line[0] === '!') {
    m = /^!(\S+)(?:\s+([\s\S]*))?$/.exec(line); if (!m) return null;
    const rest = (m[2] || '').trim();
    if (m[1].toLowerCase() === 'all') return rest ? { bot: 'all', body: rest } : null;
    return { bot: null, body: m[1] + (rest ? ' ' + rest : '') };
  }
  return null;
}

// body -> steps. Flags: "!CS" (C = careful, S = state). Defaults: careful on, state on. ";" chains steps.
function parseBody(body, store, depth = 0) {
  body = body.trim();
  if (body === '0') return [{ action: 'halt' }];
  const mk = /^makecmd\s+(perm|temp)\s+([a-z0-9_]{1,16})\s+([\s\S]+)$/i.exec(body);
  if (mk) return [{ action: 'makecmd', scope: mk[1].toLowerCase(), alias: mk[2].toLowerCase(), command: mk[3].trim() }];
  if (/^makecmd\b/i.test(body)) return [{ action: 'error', msg: 'Usage: makecmd perm|temp <alias> <command>' }];
  const steps = [];
  for (const part of body.split(';')) {
    const p = part.trim(); if (!p) continue;
    if (p === '0') { steps.push({ action: 'halt' }); continue; }
    let left = p, careful = true, state = true;
    const i = p.lastIndexOf('!');
    if (i >= 0) { const f = p.slice(i + 1).trim(); if (/^[01]{2}$/.test(f)) { left = p.slice(0, i).trim(); careful = f[0] === '1'; state = f[1] === '1'; } }
    const sc = store && store.get(left.split(/\s+/)[0]);
    if (sc) { steps.push(...(depth >= 3 ? [{ action: 'error', msg: 'Shortcut nesting too deep' }] : parseBody(sc, store, depth + 1))); continue; }
    const act = BY_LEN.find(a => left.toLowerCase().startsWith(a));
    steps.push(act ? { action: act, target: left.slice(act.length).trim(), careful, state } : { action: 'unknown', raw: left });
  }
  return steps;
}
module.exports = { parseLine, parseBody, ShortcutStore, ACTIONS };
