const express = require('express'), path = require('path'), mineflayer = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const { parseLine, parseBody, ShortcutStore, ACTIONS } = require('./parser');

const list = (v, d) => (v || d || '').split(',').map(s => s.trim()).filter(Boolean);
const cfg = {
  host: process.env.MC_HOST || 'localhost', port: +(process.env.MC_PORT || 25565),
  version: process.env.MC_VERSION || false, auth: process.env.MC_AUTH || 'offline',
  pass: process.env.DASH_PASSWORD || '', bots: list(process.env.BOTS || process.env.MC_USERNAME, 'pixi'),
  owners: list(process.env.OWNERS).map(s => s.toLowerCase()), autoAfk: process.env.AUTO_AFK !== 'false',
};
const logs = [];
const log = m => { logs.push(new Date().toLocaleTimeString() + '  ' + m); if (logs.length > 150) logs.shift(); console.log(m); };
const store = new ShortcutStore(process.env.COMMANDS_FILE || './commands.json');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const air = b => !b || /air$/.test(b.name), liquid = b => b && /lava|water/.test(b.name);
const movements = (b, careful) => {
  const m = new Movements(b);
  m.canDig = !careful;
  m.canPlace = !careful;
  m.allowSprinting = true;
  m.allow1x1tunnels = !careful;
  return m;
};

const placeBlockAt = async (b, targetPos) => {
  const item = b.inventory.items().find(i => /dirt|cobblestone|stone|planks|rack/.test(i.name) || (i.stackSize && !/sword|pickaxe|axe|shovel|hoe|bow|helmet|chestplate|leggings|boots|totem|shield/.test(i.name)));
  if (!item) return false;
  const offsets = [
    { pos: targetPos.offset(0, -1, 0), face: { x: 0, y: 1, z: 0 } },
    { pos: targetPos.offset(0, 1, 0), face: { x: 0, y: -1, z: 0 } },
    { pos: targetPos.offset(-1, 0, 0), face: { x: 1, y: 0, z: 0 } },
    { pos: targetPos.offset(1, 0, 0), face: { x: -1, y: 0, z: 0 } },
    { pos: targetPos.offset(0, 0, -1), face: { x: 0, y: 0, z: 1 } },
    { pos: targetPos.offset(0, 0, 1), face: { x: 0, y: 0, z: -1 } },
  ];
  const ref = offsets.find(o => {
    const blk = b.blockAt(o.pos);
    return blk && !air(blk) && !liquid(blk);
  });
  if (!ref) return false;
  try {
    await b.equip(item, 'hand');
    await b.placeBlock(b.blockAt(ref.pos), ref.face);
    return true;
  } catch (e) { return false; }
};

const breakObstacle = async (b, block) => {
  if (!block || air(block) || liquid(block) || !block.diggable) return false;
  try {
    const tool = b.pathfinder && b.pathfinder.bestHarvestTool ? b.pathfinder.bestHarvestTool(block) : null;
    if (tool) await b.equip(tool, 'hand');
    await b.dig(block);
    return true;
  } catch (e) { return false; }
};

// Each task returns { stop } or null. Only one long task runs per bot at a time.
const TASKS = {
  afk(c, { careful }) {
    const b = c.bot; let t;
    const pulse = (k, ms) => { b.setControlState(k, true); setTimeout(() => b.setControlState(k, false), ms); };
    const tick = () => {
      if (b.entity) {
        b.look(Math.random() * 6.28, (Math.random() - .5) * .6, true);
        const r = Math.random();
        if (r < .4) pulse('jump', 300); else if (!careful && r < .75) pulse('forward', 600 + Math.random() * 800); else if (r < .85) pulse('sneak', 800);
      }
      t = setTimeout(tick, 3000 + Math.random() * 5000);
    };
    tick(); return { stop: () => clearTimeout(t) };
  },
  mineforward(c, { careful }) {
    const b = c.bot; let run = true;
    const yaw = Math.round(b.entity.yaw / (Math.PI / 2)) * (Math.PI / 2);
    const dx = Math.round(-Math.sin(yaw)), dz = Math.round(-Math.cos(yaw));
    b.look(yaw, 0, true); if (careful) b.setControlState('sneak', true);
    (async () => {
      while (run && c.bot === b) {
        try {
          const p = b.entity.position.floored();
          const feet = b.blockAt(p.offset(dx, 0, dz)), head = b.blockAt(p.offset(dx, 1, dz)), below = b.blockAt(p.offset(dx, -1, dz));
          if (careful && (liquid(feet) || liquid(head) || liquid(below) || (air(below) && air(feet)))) { c.say('Hazard ahead, stopped'); return c.finish(); }
          let actionDone = false;
          if (!careful && (air(below) || liquid(below))) {
            b.setControlState('forward', false);
            if (await placeBlockAt(b, p.offset(dx, -1, dz))) actionDone = true;
          }
          for (const blk of [feet, head]) {
            if (air(blk) || !run) continue;
            if (!blk.diggable) { c.say('Blocked by ' + blk.name); return c.finish(); }
            b.setControlState('forward', false);
            await breakObstacle(b, blk);
            actionDone = true;
          }
          if (run) b.setControlState('forward', true);
          await sleep(actionDone ? 100 : 250);
        } catch (e) { await sleep(500); }
      }
    })();
    return { stop: () => { run = false; b.setControlState('forward', false); b.setControlState('sneak', false); } };
  },
  follow(c, { target, careful, user }) {
    const b = c.bot, name = target || user; let ent;
    const seen = () => b.players[name] && b.players[name].entity;
    const upd = () => { const e = seen(); if (e && e !== ent) { ent = e; b.pathfinder.setMovements(movements(b, careful)); b.pathfinder.setGoal(new goals.GoalFollow(e, 2), true); } };
    if (!seen()) { c.say(`Can't see ${name}`); return null; }
    upd(); const t = setInterval(upd, 2000);
    return { stop: () => { clearInterval(t); b.pathfinder.setGoal(null); } };
  },
  kill(c, { target, careful }) {
    const b = c.bot;
    if (!target || cfg.bots.some(n => n.toLowerCase() === target.toLowerCase())) { c.say('Give a player to target'); return null; }
    let last = 0, goalEnt;
    const t = setInterval(() => {
      const e = b.players[target] && b.players[target].entity; if (!e) return;
      if (e !== goalEnt) { goalEnt = e; b.pathfinder.setMovements(movements(b, careful)); b.pathfinder.setGoal(new goals.GoalFollow(e, 2), true); }
      if (b.entity.position.distanceTo(e.position) < 3.5) { b.lookAt(e.position.offset(0, e.height * .9, 0)); if (Date.now() - last > 650) { b.attack(e); last = Date.now(); } }
    }, 300);
    return { stop: () => { clearInterval(t); b.pathfinder.setGoal(null); } };
  },
  attack(c) {   // fights the nearest hostile mob
    const b = c.bot; let last = 0;
    const t = setInterval(() => {
      const e = b.nearestEntity(x => (x.type === 'hostile' || x.kind === 'Hostile mobs') && x.position.distanceTo(b.entity.position) < 4); if (!e) return;
      b.lookAt(e.position.offset(0, e.height * .9, 0)); if (Date.now() - last > 650) { b.attack(e); last = Date.now(); }
    }, 300);
    return { stop: () => clearInterval(t) };
  },
  guard(c, { target, careful, user }) {   // follows a player or mob and fights hostile mobs near it
    const b = c.bot, name = target || user; let ent, last = 0;
    const findTarget = () => {
      if (!name) return null;
      if (b.players[name] && b.players[name].entity) return b.players[name].entity;
      const lower = name.toLowerCase();
      return b.nearestEntity(x => x !== b.entity && (
        (x.username && x.username.toLowerCase() === lower) ||
        (x.name && x.name.toLowerCase() === lower) ||
        (x.type && x.type.toLowerCase() === lower)
      ));
    };
    if (!findTarget()) { c.say(`Can't see ${name}`); return null; }
    const equipBestWeapon = () => {
      const w = b.inventory.items().find(i => /sword|_axe/.test(i.name));
      if (w) b.equip(w, 'hand').catch(() => {});
    };
    const t = setInterval(() => {
      const e = (ent && ent.isValid) ? ent : findTarget();
      if (e && e !== ent) { ent = e; b.pathfinder.setMovements(movements(b, careful)); b.pathfinder.setGoal(new goals.GoalFollow(e, 2), true); }
      const m = b.nearestEntity(x => x !== b.entity && x !== e && (x.type === 'hostile' || x.kind === 'Hostile mobs') && (x.position.distanceTo(b.entity.position) < 6 || (e && x.position.distanceTo(e.position) < 6)));
      if (m) { equipBestWeapon(); b.lookAt(m.position.offset(0, m.height * .9, 0)); if (Date.now() - last > 600) { b.attack(m); last = Date.now(); } }
    }, 300);
    return { stop: () => { clearInterval(t); b.pathfinder.setGoal(null); } };
  },
  tp(c, { target, user }) {    // walks to the player (real /tp needs op)
    const b = c.bot, name = target || user, e = b.players[name] && b.players[name].entity;
    if (!e) { c.say(`Can't see ${name}`); return null; }
    b.pathfinder.setMovements(movements(b, true)); b.pathfinder.setGoal(new goals.GoalNear(e.position.x, e.position.y, e.position.z, 1));
    return { stop: () => b.pathfinder.setGoal(null) };
  },
};

class Ctl {
  constructor(name) { Object.assign(this, { name, bot: null, status: 'offline', retries: 0, banned: false, want: false, task: null, lastTask: null, idle: false, out: [], timer: null, spoke: null, warned: false }); }
  log(m) { log(`[${this.name}] ${m}`); }
  say(m) {   // rate-limited chat so servers don't kick for spam
    this.log('> ' + m); if (this.out.length < 5) this.out.push(String(m).slice(0, 200));
    if (!this.spoke) this.spoke = setInterval(() => {
      const x = this.out.shift();
      if (x === undefined) { clearInterval(this.spoke); this.spoke = null; } else if (this.bot && this.status === 'online') this.bot.chat(x);
    }, 1200);
  }
  start() {
    if (this.bot) return; this.want = true; this.status = 'connecting'; this.log(`Connecting to ${cfg.host}:${cfg.port}`);
    const b = this.bot = mineflayer.createBot({
      host: cfg.host, port: cfg.port, username: this.name, version: cfg.version, auth: cfg.auth,
      viewDistance: 'tiny', checkTimeoutInterval: 60000, profilesFolder: './auth-cache/' + this.name,
      onMsaCode: c => this.log(`MICROSOFT LOGIN: open ${c.verification_uri} and enter code ${c.user_code}`),
    });
    b.loadPlugin(pathfinder);
    b.on('spawn', () => { this.status = 'online'; this.retries = 0; this.log('Spawned'); setTimeout(() => this.resume(), 1500); });
    b.on('death', () => this.stopTask());
    b.on('chat', (u, m) => this.onChat(u, m)); b.on('whisper', (u, m) => this.onChat(u, m));
    b.on('kicked', r => { const t = typeof r === 'string' ? r : JSON.stringify(r); this.log('Kicked: ' + t); if (/banned/i.test(t)) { this.banned = true; this.log('Banned: reconnect disabled'); } });
    b.on('error', e => this.log('Error: ' + e.message));
    b.on('end', () => {
      this.stopTask(); this.bot = null; this.status = 'offline'; this.log('Disconnected');
      if (this.want && !this.banned) { const w = Math.min(15000 * 2 ** this.retries++, 300000); this.log(`Reconnecting in ${w / 1000}s`); clearTimeout(this.timer); this.timer = setTimeout(() => this.start(), w); }
    });
  }
  stop() { this.want = false; clearTimeout(this.timer); this.halt(); if (this.bot) this.bot.quit(); }
  stopTask() {
    const t = this.task; this.task = null; if (t) try { t.stop(); } catch {}
    if (this.bot) try { this.bot.clearControlStates(); this.bot.pathfinder && this.bot.pathfinder.setGoal(null); } catch {}
  }
  halt() { this.stopTask(); this.lastTask = null; this.idle = true; }   // user-requested stop: don't auto-resume
  finish() { this.stopTask(); this.lastTask = null; }
  begin(name, opts, remember = true) {
    if (!this.bot || this.status !== 'online') return false;
    this.stopTask(); const t = TASKS[name](this, opts); if (!t) return false;
    this.task = { name, stop: t.stop }; if (remember) { this.lastTask = { name, opts }; this.idle = false; }
    this.log('Task: ' + name); return true;
  }
  resume() {   // after reconnect or respawn: restore last task, or AFK if nothing was set
    if (!this.bot || this.task || this.idle) return;
    const t = this.lastTask || (cfg.autoAfk && { name: 'afk', opts: { careful: true } }); if (t) this.begin(t.name, t.opts, false);
  }
  isTarget(p) { return p.bot === 'all' || (p.bot === null ? this.name === cfg.bots[0] : p.bot === this.name.toLowerCase()); }
  onChat(u, m) {
    if (u === this.name) return; const p = parseLine(m); if (!p || !this.isTarget(p)) return;
    if (!cfg.owners.includes(u.toLowerCase())) { if (!this.warned) { this.warned = true; this.log(`Ignored command from ${u}. Add them to OWNERS to allow it`); } return; }
    this.run(p, u);
  }
  async run(p, user) { try { for (const s of parseBody(p.body, store)) await this.exec(s, user); } catch (e) { this.log('Command error: ' + e.message); } }
  async drop(careful) {
    const b = this.bot;
    for (const it of b.inventory.items()) { if (careful && /pickaxe|sword|_axe|shovel/.test(it.name)) continue; try { await b.tossStack(it); } catch {} await sleep(150); }
    this.say('Inventory dropped');
  }
  async exec(s, user) {
    const b = this.bot; if (!b) return;
    switch (s.action) {
      case 'error': return this.say(s.msg);
      case 'unknown': return this.say(`Unknown: ${s.raw}. Try help`);
      case 'halt': case 'stop': this.halt(); return this.say('Stopped');
      case 'makecmd':
        if (ACTIONS.some(a => s.alias.startsWith(a))) return this.say('Alias clashes with a built-in');
        store.set(s.scope, s.alias, s.command); return this.say(`Saved ${s.alias} (${s.scope})`);
      case 'delcmd': return this.say(store.del(s.target) ? 'Deleted' : 'No such shortcut');
      case 'ping': return this.say(`pong | ${this.task ? this.task.name : 'idle'} | up ${Math.round(process.uptime() / 60)}m`);
      case 'help': return this.say('*bot action!CS (C=careful S=on) | *bot 0 stops | ' + ACTIONS.join(' '));
      case 'skin': return /^\w{1,16}$/.test(s.target) ? this.say('/skin ' + s.target) : this.say('Usage: skin <name>');   // needs SkinsRestorer
      case 'look': { const n = s.target || user, e = b.players[n] && b.players[n].entity; return e ? b.lookAt(e.position.offset(0, e.height, 0)) : this.say(`Can't see ${n}`); }
      case 'dropinv': return s.state ? this.drop(s.careful) : undefined;
    }
    if (!s.state) { if (this.task && this.task.name === s.action) this.halt(); return this.say(s.action + ' off'); }
    this.begin(s.action, { target: s.target, careful: s.careful, user }, s.action !== 'tp');
  }
}

const ctls = new Map(cfg.bots.map(n => [n.toLowerCase(), new Ctl(n)]));
const pick = n => n ? [ctls.get(String(n).toLowerCase())].filter(Boolean) : [...ctls.values()];
process.on('uncaughtException', e => log('Uncaught: ' + e.message));
process.on('unhandledRejection', e => log('Unhandled: ' + (e && e.message || e)));

let agent = null;   // optional AI operator (needs AI_API_KEY + DASH_PASSWORD)
try {
  if (process.env.AI_API_KEY) agent = require('./ai')({
    pass: cfg.pass, names: cfg.bots, note: m => log(m), logs: n => logs.slice(-n),
    status: () => [...ctls.values()].map(c => ({ name: c.name, status: c.status, task: c.task && c.task.name })),
    cmd: line => { let l = String(line).trim(); if (l && !/^[*!]/.test(l)) l = '*' + l; const p = parseLine(l); if (p) for (const c of ctls.values()) if (c.isTarget(p)) c.run(p, '#dash'); },
  });
} catch (e) { log('AI disabled: ' + e.message); }

const app = express(); app.use(express.json());
app.use((req, res, next) => (!cfg.pass || req.path === '/' || req.path === '/health' || req.headers['x-pass'] === cfg.pass) ? next() : res.status(401).json({ error: 'Wrong password' }));
app.get('/', (_, res) => res.sendFile(path.join(__dirname, 'dashboard.html')));
app.get('/health', (_, res) => res.send('ok'));
app.get('/api/status', (_, res) => res.json({ host: cfg.host, port: cfg.port, owners: cfg.owners.length, ai: !!agent, logs,
  bots: [...ctls.values()].map(c => ({ name: c.name, status: c.status, task: c.task && c.task.name })) }));
app.post('/api/start', (req, res) => { pick(req.body.bot).forEach(c => { c.banned = false; c.retries = 0; c.idle = false; c.start(); }); res.json({ ok: true }); });
app.post('/api/stop', (req, res) => { pick(req.body.bot).forEach(c => c.stop()); res.json({ ok: true }); });
app.post('/api/cmd', (req, res) => {   // dashboard commands skip the OWNERS check (the dashboard is password-protected)
  let l = String(req.body.line || '').trim(); if (l && !/^[*!]/.test(l)) l = '*' + l;
  const p = parseLine(l); if (p) for (const c of ctls.values()) if (c.isTarget(p)) c.run(p, '#dash');
  res.json({ ok: !!p });
});
app.post('/api/ai', async (req, res) => {
  if (!agent) return res.json({ reply: 'AI is off. Set AI_API_KEY and DASH_PASSWORD on Render.' });
  res.json({ reply: await agent.run(String(req.body.msg || '').slice(0, 2000)) });
});
app.listen(process.env.PORT || 3000, () => {
  log('Dashboard running'); if (!cfg.owners.length) log('OWNERS not set: in-game commands are ignored (dashboard still works)');
  [...ctls.values()].forEach((c, i) => setTimeout(() => c.start(), i * 6000));   // stagger logins to avoid connection throttling
});
