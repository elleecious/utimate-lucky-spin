const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
	Server
} = require('socket.io');

const PORT = process.env.PORT || 3000;
const SCHEMA = 1;
const DATA = path.join(__dirname, 'database', 'data.json');
fs.mkdirSync(path.dirname(DATA), {
	recursive: true
});
let D = {
	kv: {},
	spins: [],
	audit: []
};
try {
	D = {
		...D,
		...JSON.parse(fs.readFileSync(DATA, 'utf8'))
	};
} catch (e) {
	if (fs.existsSync(DATA)) {
		fs.copyFileSync(DATA, DATA + '.corrupt-' + Date.now());
		console.error('data.json unreadable, copy saved');
	}
}
const persist = () => {
	const t = DATA + '.tmp';
	fs.writeFileSync(t, JSON.stringify(D));
	fs.renameSync(t, DATA);
}; // atomic write
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const manilaDay = (d = new Date()) => d.toLocaleDateString('en-CA', {
	timeZone: 'Asia/Manila'
});
const manilaTime = (d = new Date()) => d.toLocaleTimeString('en-GB', {
	timeZone: 'Asia/Manila',
	hour12: false
});

function eligibleDates(start, end) {
	const out = [];
	let d = new Date(start + 'T00:00:00Z');
	const e = new Date(end + 'T00:00:00Z');
	for (; d <= e; d = new Date(d.getTime() + 864e5)) {
		const w = d.getUTCDay();
		if (w === 5 || w === 6 || w === 0) out.push(d.toISOString().slice(0, 10));
	}
	return out;
}
const DEFAULTS = {
	promo: {
		name: 'The Ultimate Lucky Spin',
		start: '2026-12-04',
		end: '2027-01-02',
		active: true,
		windowStart: '17:00',
		windowEnd: '22:00',
		dates: eligibleDates('2026-12-04', '2027-01-02'),
		drawsPerDay: 5,
		drawTimes: ['', '', '', '', '']
	},
	wheel: {
		prizes: [10000, 1000, 5000, 2000, 3000, 1000, 7500, 2000, 3000, 1000],
		probabilities: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10],
		verified: false,
		locked: false
	},
	awarding: {
		slot: 'Gaming Credits',
		table: 'Promotional Chips',
		finalized: false
	},
	branding: {
		subtitle: 'Kaban Hotel & Casino Boracay',
		primary: '#E0322E',
		secondary: '#F5A623',
		welcome: 'GOOD LUCK!',
		winMessage: 'CONGRATULATIONS! YOU WON!',
		background: ''
	},
	sound: {
		enabled: true,
		volume: 0.7
	},
	settings: {
		spinSeconds: 8,
		allowOutsideSchedule: false
	},
	admin: {
		hash: sha('admin123')
	}
};
const getCfg = k => D.kv[k] ?? DEFAULTS[k];
const setCfg = (k, v) => {
	D.kv[k] = v;
	persist();
};
for (const k of Object.keys(DEFAULTS))
	if (!D.kv[k]) D.kv[k] = DEFAULTS[k];
// Migrate existing wheel configurations created before weighted probabilities.
if (!Array.isArray(D.kv.wheel.probabilities) || D.kv.wheel.probabilities.length !== 10) {
	D.kv.wheel.probabilities = Array(10).fill(10);
	D.kv.wheel.verified = false;
	persist();
}
const audit = (actor, action, detail = '') => {
	D.audit.push({
		id: D.audit.length + 1,
		ts: new Date().toISOString(),
		actor,
		action,
		detail: typeof detail === 'string' ? detail : JSON.stringify(detail)
	});
	persist();
};
const spinRow = id => D.spins.find(s => s.id === id);

let current = null; // {spin, phase:'spinning'|'announced', startedAt, seconds}
const pend = D.spins.filter(s => s.status === 'In Progress').pop();
if (pend) current = {
	spin: pend,
	phase: 'announced',
	startedAt: Date.now(),
	seconds: 0
};

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.json({
	limit: '25mb'
}));
app.use(express.static(path.join(__dirname, '..', 'frontend')));

const sessions = new Map();
const adminOnly = (req, res, next) => sessions.has(req.headers['x-token']) ? next() : res.status(401).json({
	error: 'Admin login required'
});
const publicCfg = () => ({
	promo: getCfg('promo'),
	wheel: getCfg('wheel'),
	awarding: getCfg('awarding'),
	branding: getCfg('branding'),
	sound: getCfg('sound'),
	settings: getCfg('settings')
});
const todayStats = () => {
	const day = manilaDay(),
		p = getCfg('promo');
	const done = D.spins.filter(s => s.draw_day === day && s.status !== 'Voided').length;
	return {
		day,
		done,
		remaining: Math.max(0, p.drawsPerDay - done)
	};
};
const devices = {
	display: new Set(),
	trigger: new Set(),
	admin: new Set()
};
const state = () => ({
	current,
	serverNow: Date.now(),
	today: todayStats(),
	cfg: publicCfg(),
	devices: {
		display: devices.display.size,
		trigger: devices.trigger.size,
		admin: devices.admin.size
	}
});
const pushState = () => io.emit('state', state());

function finishSpin() {
	if (!current || current.phase !== 'spinning') return;
	const s = spinRow(current.spin.id);
	if (s.status === 'In Progress') s.status = 'Completed';
	persist();
	current.spin = s;
	current.phase = 'announced';
	audit('system', 'draw.completed', s.id);
	io.emit('winner:announced', s);
	io.emit('draw:completed', s);
	pushState();
}

function validate(b) {
	const p = getCfg('promo'),
		w = getCfg('wheel');
	if (current) return 'A draw is already in progress. Admin must release it first.';
	if (!b.requestId) return 'Missing request ID.';
	if (D.spins.some(x => x.request_id === b.requestId)) return 'Duplicate request.';
	if (!w.verified) return 'Wheel configuration has not been verified by Events & Promotions.';
	if (!Array.isArray(w.probabilities) || w.probabilities.length !== 10 || w.probabilities.some(n => !Number.isFinite(Number(n)) || Number(n) <= 0) || w.probabilities.reduce((sum, n) => sum + Math.round(Number(n) * 100), 0) !== 10000) return 'Wheel probabilities are invalid. Admin must correct and verify the configuration.';
	if (!p.active) return 'Promotion is not active.';
	return null;
}

function doSpin(b) {
	const err = validate(b);
	if (err) throw new Error(err);
	const w = getCfg('wheel'),
		s = getCfg('settings'),
		now = new Date(),
		day = manilaDay(now);
	// Weighted, cryptographically secure selection using basis points (0.01% precision).
	const weights = w.probabilities.map(p => Math.round(Number(p) * 100));
	const totalWeight = weights.reduce((a, b) => a + b, 0);
	const ticket = crypto.randomInt(0, totalWeight);
	let cumulative = 0,
		seg = weights.length - 1;
	for (let i = 0; i < weights.length; i++) {
		cumulative += weights[i];
		if (ticket < cumulative) {
			seg = i;
			break;
		}
	}
	const id = 'DRW-' + day.replace(/-/g, '') + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
	const rec = {
		id,
		request_id: b.requestId,
		draw_day: day,
		draw_no: D.spins.filter(x => x.draw_day === day).length + 1,
		player_name: '',
		player_id: '',
		category: '',
		prize: w.prizes[seg],
		segment: seg + 1,
		method: 'Trigger Tablet',
		initiated_by: 'Trigger',
		awarding: 'Unclassified',
		status: 'In Progress',
		created_at: now.toISOString(),
		draw_time: manilaTime(now),
		void_reason: null,
		wheel_snapshot: JSON.stringify(w.prizes),
		probability_snapshot: JSON.stringify(w.probabilities),
		segment_angle_snapshot: 36
	};
	D.spins.push(rec);
	try {
		persist();
	} catch (e) {
		D.spins.pop();
		throw new Error('Could not save result; spin cancelled.');
	}
	return {
		id,
		seconds: s.spinSeconds
	};
}

io.on('connection', sock => {
	const role = sock.handshake.query.role;
	if (devices[role]) {
		devices[role].add(sock.id);
		io.emit('device:connected', {
			role
		});
		pushState();
	}
	sock.emit('state', state());
	sock.on('disconnect', () => {
		if (devices[role]) {
			devices[role].delete(sock.id);
			io.emit('device:disconnected', {
				role
			});
			pushState();
		}
	});
	sock.on('spin:request', (b, ack) => {
		if (role !== 'trigger') return ack?.({
			error: 'Not a trigger device'
		});
		try {
			io.emit('spin:requested', {
				requestId: b.requestId
			});
			const {
				id,
				seconds
			} = doSpin(b);
			current = {
				spin: spinRow(id),
				phase: 'spinning',
				startedAt: Date.now(),
				seconds
			};
			audit('trigger', 'spin.started', id);
			io.emit('spin:validated', {
				id
			});
			io.emit('winner:selected', {
				id,
				segment: current.spin.segment
			});
			io.emit('spin:started', {
				spin: current.spin,
				seconds,
				serverNow: Date.now()
			});
			pushState();
			setTimeout(() => {
				if (current && current.spin.id === id) finishSpin();
			}, (seconds + 4) * 1000); // failsafe if LED wall is offline
			ack?.({
				ok: true,
				id
			});
		} catch (e) {
			ack?.({
				error: e.message
			});
		}
	});
	sock.on('animation:done', ({
		id
	}) => {
		if (role === 'display' && current?.spin.id === id) {
			io.emit('animation:completed', {
				id
			});
			finishSpin();
		}
	});
});

app.get('/api/state', (req, res) => res.json(state()));
app.post('/api/login', (req, res) => {
	if (sha(req.body.password) !== getCfg('admin').hash) {
		audit('unknown', 'admin.login.failed');
		return res.status(401).json({
			error: 'Invalid password'
		});
	}
	const t = crypto.randomBytes(24).toString('hex');
	sessions.set(t, Date.now());
	audit('admin', 'admin.login');
	res.json({
		token: t
	});
});
app.post('/api/admin/logout', adminOnly, (req, res) => {
	sessions.delete(req.headers['x-token']);
	audit('admin', 'admin.logout');
	res.json({
		ok: true
	});
});
app.post('/api/admin/next', adminOnly, (req, res) => {
	if (current?.phase === 'spinning') return res.status(409).json({
		error: 'Spin still in progress.'
	});
	current = null;
	audit('admin', 'draw.next');
	io.emit('next:ready');
	pushState();
	res.json({
		ok: true
	});
});
app.post('/api/admin/config/:key', adminOnly, (req, res) => {
	const k = req.params.key,
		v = req.body.value;
	if (!['promo', 'wheel', 'awarding', 'branding', 'sound', 'settings'].includes(k)) return res.status(400).json({
		error: 'Unknown section'
	});
	if (k === 'wheel') {
		if (current || getCfg('wheel').locked && !req.body.unlock) return res.status(423).json({
			error: 'Configuration locked (draw active or lock enabled).'
		});
		if (!req.body.confirm) return res.status(400).json({
			error: 'Confirmation required.'
		});
		if (!Array.isArray(v.prizes) || v.prizes.length !== 10 || v.prizes.some(n => !Number.isInteger(n) || n <= 0)) return res.status(400).json({
			error: 'Exactly 10 positive integer prizes required.'
		});
		if (!Array.isArray(v.probabilities) || v.probabilities.length !== 10 || v.probabilities.some(n => !Number.isFinite(Number(n)) || Number(n) <= 0 || Number(n) > 100 || Math.abs(Math.round(Number(n) * 100) - Number(n) * 100) > 1e-7)) return res.status(400).json({
			error: 'Exactly 10 positive probabilities are required. Each must be greater than 0%, at most 100%, and use no more than 2 decimal places.'
		});
		const probabilityTotal = v.probabilities.reduce((sum, n) => sum + Math.round(Number(n) * 100), 0);
		if (probabilityTotal !== 10000) return res.status(400).json({
			error: 'The total probability must equal exactly 100%. Current total: ' + (probabilityTotal / 100) + '%.'
		});
		v.probabilities = v.probabilities.map(Number);
		// Any prize/probability edit requires a fresh Events & Promotions verification.
		if (JSON.stringify(v.prizes) !== JSON.stringify(getCfg('wheel').prizes) || JSON.stringify(v.probabilities) !== JSON.stringify(getCfg('wheel').probabilities)) v.verified = false;
	}
	if (k === 'promo' && (!v.start || !v.end || !Array.isArray(v.dates))) return res.status(400).json({
		error: 'Invalid promo data'
	});
	setCfg(k, v);
	audit('admin', 'config.' + k, v);
	pushState();
	res.json({
		ok: true
	});
});
app.post('/api/admin/eligible', adminOnly, (req, res) => res.json(eligibleDates(req.body.start, req.body.end)));
app.post('/api/admin/password', adminOnly, (req, res) => {
	if (!req.body.password || req.body.password.length < 6) return res.status(400).json({
		error: 'Min 6 characters'
	});
	setCfg('admin', {
		hash: sha(req.body.password)
	});
	audit('admin', 'admin.password.changed');
	res.json({
		ok: true
	});
});

const filterWinners = q => D.spins.filter(s => (!q.q || [s.player_name, s.player_id, s.id].some(x => (x || '').toLowerCase().includes(q.q.toLowerCase()))) &&
		(!q.date || s.draw_day === q.date) && (!q.prize || s.prize === +q.prize) && (!q.category || s.category === q.category))
	.sort((a, b) => b.created_at.localeCompare(a.created_at));
app.get('/api/admin/winners', adminOnly, (req, res) => res.json(filterWinners(req.query)));
app.get('/api/winners/recent', (req, res) => res.json(filterWinners({}).filter(s => s.status !== 'Voided').slice(0, 8)));
app.post('/api/admin/winner-edit', adminOnly, (req, res) => { // optional: add player details after the spin
	const s = spinRow(req.body.id);
	if (!s) return res.status(404).json({
		error: 'Not found'
	});
	const aw = getCfg('awarding');
	s.player_name = (req.body.player_name || '').trim();
	s.player_id = (req.body.player_id || '').trim();
	s.category = ['Slot Machine', 'Table Games'].includes(req.body.category) ? req.body.category : '';
	s.awarding = s.category === 'Slot Machine' ? aw.slot : s.category === 'Table Games' ? aw.table : 'Unclassified';
	audit('admin', 'winner.edited', {
		id: s.id
	});
	res.json({
		ok: true
	});
});
const csvEsc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
app.get('/api/admin/export/winners.:fmt', (req, res) => {
	if (!sessions.has(req.query.token)) return res.status(401).end();
	const rows = filterWinners({});
	if (req.params.fmt === 'json') {
		res.setHeader('Content-Disposition', 'attachment; filename=winners.json');
		return res.json(rows);
	}
	const cols = ['id', 'draw_day', 'draw_no', 'draw_time', 'prize', 'segment', 'player_name', 'player_id', 'category', 'awarding', 'status'];
	res.setHeader('Content-Type', 'text/csv');
	res.setHeader('Content-Disposition', 'attachment; filename=winners.csv');
	res.send([cols.join(','), ...rows.map(r => cols.map(c => csvEsc(r[c])).join(','))].join('\n'));
});
app.post('/api/admin/void', adminOnly, (req, res) => {
	const {
		id,
		reason
	} = req.body;
	if (!reason?.trim()) return res.status(400).json({
		error: 'Reason required'
	});
	const s = spinRow(id);
	if (!s || s.status === 'Voided') return res.status(404).json({
		error: 'Not found or already voided'
	});
	s.status = 'Voided';
	s.void_reason = reason.trim();
	audit('admin', 'draw.voided', {
		id,
		reason
	});
	if (current?.spin.id === id && current.phase !== 'spinning') current = null;
	pushState();
	res.json({
		ok: true
	});
});
app.get('/api/admin/audit', adminOnly, (req, res) => res.json(D.audit.slice(-200).reverse()));
app.get('/api/admin/backup', adminOnly, (req, res) => res.json({
	schema: SCHEMA,
	exportedAt: new Date().toISOString(),
	config: D.kv,
	spins: D.spins,
	audit: D.audit
}));
app.post('/api/admin/restore', adminOnly, (req, res) => {
	const b = req.body;
	if (!b || b.schema !== SCHEMA || !b.config || !Array.isArray(b.spins) || !Array.isArray(b.audit)) return res.status(400).json({
		error: 'Invalid backup file or unsupported schema version.'
	});
	for (const k of Object.keys(DEFAULTS))
		if (!b.config[k]) return res.status(400).json({
			error: 'Missing config section: ' + k
		});
	// Backward-compatible restore of backups created before weighted probabilities.
	if (!Array.isArray(b.config.wheel.probabilities) || b.config.wheel.probabilities.length !== 10) {
		b.config.wheel.probabilities = Array(10).fill(10);
		b.config.wheel.verified = false;
	}
	const restoredProbabilities = b.config.wheel.probabilities;
	if (restoredProbabilities.some(n => !Number.isFinite(Number(n)) || Number(n) <= 0 || Number(n) > 100 || Math.abs(Math.round(Number(n) * 100) - Number(n) * 100) > 1e-7) || restoredProbabilities.reduce((sum, n) => sum + Math.round(Number(n) * 100), 0) !== 10000) return res.status(400).json({
		error: 'Backup contains invalid wheel probabilities.'
	});
	if (current) return res.status(409).json({
		error: 'Release the active draw before restoring.'
	});
	const old = D;
	D = {
		kv: b.config,
		spins: b.spins,
		audit: b.audit
	};
	try {
		persist();
	} catch (e) {
		D = old;
		return res.status(500).json({
			error: 'Restore failed: ' + e.message
		});
	}
	audit('admin', 'backup.restored', b.exportedAt);
	pushState();
	res.json({
		ok: true
	});
});

server.listen(PORT, '0.0.0.0', () => {
	const ips = Object.values(require('os').networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => i.address);
	console.log('Ultimate Lucky Spin is running. Open these on devices connected to the same WiFi/LAN:');
	(ips.length ? ips : ['localhost']).forEach(ip => console.log(`  Admin:   http://${ip}:${PORT}/admin/\n  Trigger: http://${ip}:${PORT}/trigger/\n  LED Wall: http://${ip}:${PORT}/display/\n`));
});