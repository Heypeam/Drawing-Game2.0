/* =============================================
   ArtGuess — game.js
   Real-time via SSE + polling fallback
   ============================================= */

// ── State ──────────────────────────────────────
const STATE = {
  roomCode: null,
  playerName: null,
  playerId: null,
  isHost: false,
  isDrawer: false,
  phase: 'lobby',      // lobby | draw | guess | result
  drawTime: 120,
  guessTime: 180,
  timerInterval: null,
  pollInterval: null,
  canvas: null,
  ctx: null,
  drawing: false,
  tool: 'pen',
  color: '#1a1a1a',
  brushSize: 8,
  lastX: 0,
  lastY: 0,
  totalTime: 120,
  word: '',
  strokes: [],          // [{type,x,y,color,size}]
  strokeIndex: 0,       // last rendered stroke index
  lastSync: 0,
};

// ── Screens ────────────────────────────────────
const screens = {
  lobby:  document.getElementById('screen-lobby'),
  room:   document.getElementById('screen-room'),
  draw:   document.getElementById('screen-draw'),
  guess:  document.getElementById('screen-guess'),
  result: document.getElementById('screen-result'),
};

function showScreen(name) {
  Object.values(screens).forEach(s => s.classList.remove('active'));
  screens[name].classList.add('active');
}

// ── Toast ──────────────────────────────────────
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2800);
}

// ── Room Code ──────────────────────────────────
async function createRoom() {
  const name = prompt('ชื่อของคุณ:');
  if (!name) return;
  STATE.playerName = name.trim() || 'ผู้เล่น';
  STATE.isHost = true;

  try {
    const res = await api('create_room', { name: STATE.playerName });
    STATE.roomCode = res.code;
    STATE.playerId = res.player_id;
    showRoomScreen();
  } catch(e) {
    toast('❌ ' + e.message);
  }
}

async function joinRoom() {
  const code = document.getElementById('join-code').value.trim().toUpperCase();
  const name = document.getElementById('join-name').value.trim() || 'ผู้เล่น';
  if (code.length !== 4) { toast('ใส่รหัสห้อง 4 ตัวนะ'); return; }
  STATE.playerName = name;
  STATE.isHost = false;

  try {
    const res = await api('join_room', { code, name });
    STATE.roomCode = res.code;
    STATE.playerId = res.player_id;
    showRoomScreen();
  } catch(e) {
    toast('❌ ' + e.message);
  }
}

function showRoomScreen() {
  document.getElementById('room-code-display').textContent = STATE.roomCode;
  showScreen('room');
  generateQR();
  startRoomPoll();
}

function generateQR() {
  const container = document.getElementById('qr-container');
  container.innerHTML = '';
  const url = `${location.origin}${location.pathname}?room=${STATE.roomCode}`;
  new QRCode(container, {
    text: url,
    width: 160,
    height: 160,
    colorDark: '#1c1309',
    colorLight: '#faf5ee',
    correctLevel: QRCode.CorrectLevel.M,
  });
}

// ── Room polling ───────────────────────────────
function startRoomPoll() {
  clearInterval(STATE.pollInterval);
  STATE.pollInterval = setInterval(pollRoom, 1500);
  pollRoom();
}

async function pollRoom() {
  try {
    const res = await api('room_state', { code: STATE.roomCode, player_id: STATE.playerId });
    updatePlayerList(res.players);
    if (res.phase === 'draw') {
      clearInterval(STATE.pollInterval);
      enterDrawPhase(res);
    }
  } catch(e) {}
}

function updatePlayerList(players) {
  const ul = document.getElementById('players-ul');
  ul.innerHTML = players.map(p =>
    `<li>${p.name}${p.is_host ? ' 👑' : ''}</li>`
  ).join('');
  document.getElementById('player-count').textContent = players.length;
  const btn = document.getElementById('start-btn');
  if (STATE.isHost) {
    btn.disabled = players.length < 2;
    btn.textContent = players.length < 2 ? 'เริ่มเกม (ต้องการ 2+ คน)' : '🎮 เริ่มเกม!';
  } else {
    btn.disabled = true;
    btn.textContent = 'รอเจ้าบ้านเริ่ม…';
  }
}

async function startGame() {
  if (!STATE.isHost) return;
  try {
    await api('start_game', { code: STATE.roomCode, player_id: STATE.playerId });
  } catch(e) {
    toast('❌ ' + e.message);
  }
}

// ── DRAW PHASE ─────────────────────────────────
function enterDrawPhase(data) {
  STATE.phase = 'draw';
  STATE.isDrawer = data.drawer_id === STATE.playerId;
  STATE.word = data.word || '';
  STATE.strokes = [];
  STATE.strokeIndex = 0;
  showScreen('draw');
  initCanvas();

  if (STATE.isDrawer) {
    document.getElementById('draw-word').textContent = STATE.word;
    document.getElementById('canvas-mask').classList.add('hidden');
    document.getElementById('draw-toolbar').style.display = 'flex';
  } else {
    document.getElementById('draw-word').textContent = '???';
    document.getElementById('canvas-mask').classList.remove('hidden');
    document.getElementById('draw-toolbar').style.display = 'none';
  }

  startCountdown('draw-timer', 'ring-fg', STATE.drawTime, onDrawEnd);
  startDrawPoll();
}

function initCanvas() {
  const canvas = document.getElementById(STATE.isDrawer ? 'game-canvas' : 'guess-canvas');
  // also init guess canvas
  STATE.canvas = document.getElementById('game-canvas');
  STATE.ctx = STATE.canvas.getContext('2d');
  STATE.ctx.lineCap = 'round';
  STATE.ctx.lineJoin = 'round';
  clearCtx();

  if (STATE.isDrawer) {
    STATE.canvas.addEventListener('mousedown', startDraw);
    STATE.canvas.addEventListener('mousemove', draw);
    STATE.canvas.addEventListener('mouseup', endDraw);
    STATE.canvas.addEventListener('mouseleave', endDraw);
    STATE.canvas.addEventListener('touchstart', touchStart, { passive: false });
    STATE.canvas.addEventListener('touchmove', touchMove, { passive: false });
    STATE.canvas.addEventListener('touchend', endDraw);
  }

  // Color/size controls
  document.getElementById('color-pick').addEventListener('input', e => STATE.color = e.target.value);
  document.getElementById('brush-size').addEventListener('input', e => STATE.brushSize = +e.target.value);
}

function clearCtx() {
  const c = STATE.ctx; const cv = STATE.canvas;
  c.fillStyle = '#ffffff'; c.fillRect(0,0,cv.width,cv.height);
}

// Drawing events
function getPos(e) {
  const r = STATE.canvas.getBoundingClientRect();
  const sx = STATE.canvas.width / r.width;
  const sy = STATE.canvas.height / r.height;
  return {
    x: (e.clientX - r.left) * sx,
    y: (e.clientY - r.top) * sy
  };
}
function getTouchPos(e) {
  const t = e.touches[0];
  return getPos(t);
}
function touchStart(e) { e.preventDefault(); const p=getTouchPos(e); startDrawAt(p.x,p.y); }
function touchMove(e)  { e.preventDefault(); const p=getTouchPos(e); drawAt(p.x,p.y); }

function startDraw(e) { const p=getPos(e); startDrawAt(p.x,p.y); }
function draw(e)       { if(!STATE.drawing) return; const p=getPos(e); drawAt(p.x,p.y); }
function endDraw()     { STATE.drawing=false; pushStroke({type:'end'}); }

function startDrawAt(x,y) {
  STATE.drawing = true;
  STATE.lastX = x; STATE.lastY = y;
  pushStroke({ type:'start', x, y, color:STATE.color, size:STATE.brushSize, tool:STATE.tool });
}
function drawAt(x,y) {
  if (!STATE.drawing) return;
  const c = STATE.ctx;
  if (STATE.tool === 'eraser') {
    c.globalCompositeOperation = 'destination-out';
    c.strokeStyle = 'rgba(0,0,0,1)';
    c.lineWidth = STATE.brushSize * 3;
  } else {
    c.globalCompositeOperation = 'source-over';
    c.strokeStyle = STATE.color;
    c.lineWidth = STATE.brushSize;
  }
  c.beginPath();
  c.moveTo(STATE.lastX, STATE.lastY);
  c.lineTo(x, y);
  c.stroke();
  STATE.lastX = x; STATE.lastY = y;
  pushStroke({ type:'draw', x, y, color:STATE.color, size:STATE.brushSize, tool:STATE.tool });
}

let strokeBatch = [];
let sendTimeout = null;
function pushStroke(s) {
  strokeBatch.push(s);
  if (!sendTimeout) {
    sendTimeout = setTimeout(flushStrokes, 80);
  }
}
async function flushStrokes() {
  sendTimeout = null;
  if (!strokeBatch.length) return;
  const batch = strokeBatch.splice(0);
  try {
    await api('push_strokes', {
      code: STATE.roomCode,
      player_id: STATE.playerId,
      strokes: batch
    });
  } catch(e) {}
}

// Poll for strokes (non-drawer) / phase changes
function startDrawPoll() {
  clearInterval(STATE.pollInterval);
  STATE.pollInterval = setInterval(pollDrawPhase, 200);
}

async function pollDrawPhase() {
  try {
    const res = await api('draw_state', {
      code: STATE.roomCode,
      player_id: STATE.playerId,
      since: STATE.strokeIndex
    });

    if (res.strokes && !STATE.isDrawer) {
      replayStrokes(res.strokes, res.offset);
      STATE.strokeIndex = res.offset + res.strokes.length;
    }

    if (res.phase === 'guess') {
      clearInterval(STATE.pollInterval);
      enterGuessPhase(res);
    }
    if (res.phase === 'result') {
      clearInterval(STATE.pollInterval);
      enterResultPhase(res);
    }
  } catch(e) {}
}

function replayStrokes(strokes, offset) {
  const c = STATE.ctx;
  if (!c) return;
  let drawing = false;
  let lx=0, ly=0;
  for (const s of strokes) {
    if (s.type === 'clear') { clearCtx(); drawing=false; continue; }
    if (s.type === 'start') {
      drawing=true; lx=s.x; ly=s.y; continue;
    }
    if (s.type === 'end') { drawing=false; continue; }
    if (s.type === 'draw' && drawing) {
      if (s.tool === 'eraser') {
        c.globalCompositeOperation='destination-out';
        c.strokeStyle='rgba(0,0,0,1)';
        c.lineWidth=s.size*3;
      } else {
        c.globalCompositeOperation='source-over';
        c.strokeStyle=s.color;
        c.lineWidth=s.size;
      }
      c.lineCap='round'; c.lineJoin='round';
      c.beginPath(); c.moveTo(lx,ly); c.lineTo(s.x,s.y); c.stroke();
      lx=s.x; ly=s.y;
    }
  }
}

function setTool(t) {
  STATE.tool = t;
  document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
  document.getElementById('tool-'+t).classList.add('active');
}

function clearCanvas() {
  clearCtx();
  pushStroke({ type:'clear' });
}

async function onDrawEnd() {
  clearInterval(STATE.pollInterval);
  if (STATE.isHost) {
    try { await api('end_draw', { code:STATE.roomCode, player_id:STATE.playerId }); } catch(e) {}
  }
}

// ── GUESS PHASE ────────────────────────────────
function enterGuessPhase(data) {
  STATE.phase = 'guess';
  showScreen('guess');

  // Mirror canvas
  const gc = document.getElementById('guess-canvas');
  const gctx = gc.getContext('2d');
  gctx.drawImage(STATE.canvas, 0, 0);

  // Poll strokes onto guess canvas too
  STATE.ctx = gctx;
  STATE.canvas = gc;
  STATE.strokeIndex = data.stroke_count || 0;

  updateHint(data.hint || '');
  clearChat();

  startCountdown('guess-timer', 'guess-ring-fg', STATE.guessTime, onGuessEnd);
  startGuessPoll();
}

function updateHint(h) {
  document.getElementById('hint-display').textContent = h;
}

function clearChat() {
  document.getElementById('chat-log').innerHTML = '';
}

function addChatMsg(msg) {
  const log = document.getElementById('chat-log');
  const div = document.createElement('div');
  div.className = `chat-msg ${msg.type || 'wrong'}`;
  if (msg.author) {
    const a = document.createElement('div');
    a.className = 'msg-author'; a.textContent = msg.author;
    div.appendChild(a);
  }
  const t = document.createElement('div');
  t.textContent = msg.text; div.appendChild(t);
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
}

async function sendGuess() {
  const input = document.getElementById('guess-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  try {
    await api('send_guess', {
      code: STATE.roomCode,
      player_id: STATE.playerId,
      guess: text
    });
  } catch(e) { toast('ส่งไม่ได้: '+e.message); }
}

function startGuessPoll() {
  clearInterval(STATE.pollInterval);
  STATE.pollInterval = setInterval(pollGuessPhase, 400);
}

let lastMsgCount = 0;
async function pollGuessPhase() {
  try {
    const res = await api('guess_state', {
      code: STATE.roomCode,
      player_id: STATE.playerId,
      since_stroke: STATE.strokeIndex,
      since_msg: lastMsgCount
    });

    if (res.strokes && res.strokes.length > 0) {
      replayStrokes(res.strokes, res.offset);
      STATE.strokeIndex = res.offset + res.strokes.length;
    }
    if (res.messages) {
      res.messages.forEach(m => addChatMsg(m));
      lastMsgCount += res.messages.length;
    }
    if (res.hint) updateHint(res.hint);
    if (res.phase === 'result') {
      clearInterval(STATE.pollInterval);
      enterResultPhase(res);
    }
  } catch(e) {}
}

async function onGuessEnd() {
  clearInterval(STATE.pollInterval);
  if (STATE.isHost) {
    try { await api('end_guess', { code:STATE.roomCode, player_id:STATE.playerId }); } catch(e) {}
  }
}

// ── RESULT PHASE ───────────────────────────────
function enterResultPhase(data) {
  STATE.phase = 'result';
  clearInterval(STATE.pollInterval);
  clearInterval(STATE.timerInterval);
  showScreen('result');
  document.getElementById('result-word-display').textContent = data.word || STATE.word;
  renderScoreboard(data.scores || []);
}

function renderScoreboard(scores) {
  const sb = document.getElementById('scoreboard');
  if (!scores.length) { sb.innerHTML = '<p style="color:#9a8a75;font-size:.9rem">ไม่มีคะแนน</p>'; return; }
  scores.sort((a,b) => b.score - a.score);
  const medals = ['🥇','🥈','🥉'];
  sb.innerHTML = scores.map((s,i) => `
    <div class="score-row">
      <div class="score-rank">${medals[i] || (i+1)}</div>
      <div class="score-name">${s.name}</div>
      <div class="score-pts">${s.score} pt</div>
    </div>
  `).join('');
}

function goLobby() {
  clearInterval(STATE.pollInterval);
  clearInterval(STATE.timerInterval);
  Object.assign(STATE, { roomCode:null, playerName:null, playerId:null,
    isHost:false, isDrawer:false, phase:'lobby', strokes:[], strokeIndex:0 });
  showScreen('lobby');
}

// ── TIMER ──────────────────────────────────────
function startCountdown(numId, ringId, seconds, onEnd) {
  clearInterval(STATE.timerInterval);
  STATE.totalTime = seconds;
  let remaining = seconds;
  const numEl = document.getElementById(numId);
  const ringEl = document.getElementById(ringId);
  const circumference = 2 * Math.PI * 26; // r=26

  function tick() {
    numEl.textContent = remaining;
    const offset = circumference * (1 - remaining / STATE.totalTime);
    ringEl.style.strokeDashoffset = offset;
    if (remaining <= 10) ringEl.style.stroke = 'var(--rose)';
    else if (remaining <= 30) ringEl.style.stroke = 'var(--amber)';
    else ringEl.style.stroke = 'var(--sienna)';
    if (remaining <= 0) { clearInterval(STATE.timerInterval); onEnd(); return; }
    remaining--;
  }
  tick();
  STATE.timerInterval = setInterval(tick, 1000);
}

// ── API helper ─────────────────────────────────
async function api(action, body = {}) {
  const res = await fetch('server.php', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...body })
  });
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(data.error || 'Server error');
  return data;
}

// ── QR auto-join from URL ───────────────────────
(function() {
  const p = new URLSearchParams(location.search);
  const r = p.get('room');
  if (r) {
    document.getElementById('join-code').value = r.toUpperCase();
    document.getElementById('join-code').scrollIntoView();
  }
})();
