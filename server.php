<?php
/**
 * ArtGuess — server.php
 * Real-time drawing game backend
 * Requires PHP 7.4+ and write-access to ./data/
 */

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }

// ── Config ─────────────────────────────────────
define('DATA_DIR',  __DIR__ . '/data/');
define('DRAW_TIME',  120);   // seconds
define('GUESS_TIME', 180);   // seconds

$WORD_LIST = [
  'แมว','หมา','ช้าง','ปลา','นก','กบ','เต่า','ม้า','ไก่','ลิง',
  'บ้าน','รถยนต์','จักรยาน','เรือ','เครื่องบิน','รถไฟ','จรวด',
  'ดอกไม้','ต้นไม้','ดวงอาทิตย์','ดวงจันทร์','ดาว','เมฆ','ฝน',
  'แอปเปิ้ล','กล้วย','แตงโม','สตรอว์เบอร์รี','ส้ม','องุ่น',
  'พิซซ่า','เค้ก','ไอศกรีม','กาแฟ','ชา','ขนมปัง',
  'กีตาร์','เปียโน','กลอง','ไวโอลิน',
  'ดินสอ','หนังสือ','แว่นตา','โทรศัพท์','คอมพิวเตอร์',
  'ภูเขา','ทะเล','แม่น้ำ','ทะเลทราย','น้ำตก',
];

// ── Bootstrap ──────────────────────────────────
if (!is_dir(DATA_DIR)) mkdir(DATA_DIR, 0755, true);

// ── Input ──────────────────────────────────────
$body = json_decode(file_get_contents('php://input'), true);
if (!$body) { err('Invalid JSON'); }
$action = $body['action'] ?? '';

// ── Dispatch ───────────────────────────────────
switch ($action) {
  case 'create_room':  act_create_room($body);  break;
  case 'join_room':    act_join_room($body);    break;
  case 'room_state':   act_room_state($body);   break;
  case 'start_game':   act_start_game($body);   break;
  case 'push_strokes': act_push_strokes($body); break;
  case 'draw_state':   act_draw_state($body);   break;
  case 'end_draw':     act_end_draw($body);     break;
  case 'send_guess':   act_send_guess($body);   break;
  case 'guess_state':  act_guess_state($body);  break;
  case 'end_guess':    act_end_guess($body);    break;
  default: err('Unknown action');
}

// ── Actions ────────────────────────────────────

function act_create_room($b) {
  $name = sanitize($b['name'] ?? 'Host');
  $code = gen_code();
  $pid  = gen_id();
  $room = [
    'code'       => $code,
    'phase'      => 'lobby',
    'created_at' => time(),
    'players'    => [
      $pid => ['id'=>$pid, 'name'=>$name, 'is_host'=>true, 'score'=>0]
    ],
    'drawer_id'  => null,
    'word'       => '',
    'strokes'    => [],
    'messages'   => [],
    'phase_start'=> 0,
  ];
  save_room($code, $room);
  ok(['code'=>$code, 'player_id'=>$pid]);
}

function act_join_room($b) {
  $code = strtoupper(sanitize($b['code'] ?? ''));
  $name = sanitize($b['name'] ?? 'Player');
  $room = load_room($code);
  if (!$room) err('ไม่พบห้องนี้');
  if ($room['phase'] !== 'lobby') err('เกมเริ่มไปแล้ว');
  if (count($room['players']) >= 8) err('ห้องเต็มแล้ว');

  $pid = gen_id();
  $room['players'][$pid] = ['id'=>$pid,'name'=>$name,'is_host'=>false,'score'=>0];
  save_room($code, $room);
  ok(['code'=>$code, 'player_id'=>$pid]);
}

function act_room_state($b) {
  $room = load_room_auth($b);
  ok([
    'phase'   => $room['phase'],
    'players' => array_values($room['players']),
  ]);
}

function act_start_game($b) {
  global $WORD_LIST;
  $room = load_room_auth($b, true); // host only
  if ($room['phase'] !== 'lobby') err('เกมเริ่มไปแล้ว');
  if (count($room['players']) < 2) err('ต้องการ 2 คนขึ้นไป');

  $pids = array_keys($room['players']);
  $drawer = $pids[array_rand($pids)];
  $word   = $WORD_LIST[array_rand($WORD_LIST)];

  $room['phase']       = 'draw';
  $room['drawer_id']   = $drawer;
  $room['word']        = $word;
  $room['strokes']     = [];
  $room['messages']    = [];
  $room['phase_start'] = time();
  save_room($room['code'], $room);

  ok(['ok'=>true]);
}

function act_push_strokes($b) {
  $room    = load_room_auth($b);
  $pid     = $b['player_id'];
  $strokes = $b['strokes'] ?? [];

  if ($room['drawer_id'] !== $pid) err('ไม่ใช่คนวาด');
  if (!is_array($strokes)) err('strokes ต้องเป็น array');

  // Sanitize each stroke
  $clean = [];
  foreach ($strokes as $s) {
    $type = $s['type'] ?? '';
    if ($type === 'clear') { $clean[] = ['type'=>'clear']; continue; }
    if ($type === 'end')   { $clean[] = ['type'=>'end'];   continue; }
    if ($type === 'start') {
      $clean[] = ['type'=>'start','x'=>round($s['x'],1),'y'=>round($s['y'],1),
                  'color'=>sanitize($s['color']??'#000'),'size'=>(int)($s['size']??4),
                  'tool'=>sanitize($s['tool']??'pen')];
      continue;
    }
    if ($type === 'draw') {
      $clean[] = ['type'=>'draw','x'=>round($s['x'],1),'y'=>round($s['y'],1),
                  'color'=>sanitize($s['color']??'#000'),'size'=>(int)($s['size']??4),
                  'tool'=>sanitize($s['tool']??'pen')];
    }
  }
  $room['strokes'] = array_merge($room['strokes'], $clean);
  // Auto-end draw phase by time
  if ($room['phase'] === 'draw' && (time() - $room['phase_start']) >= DRAW_TIME) {
    transition_to_guess($room);
  }
  save_room($room['code'], $room);
  ok(['ok'=>true,'count'=>count($room['strokes'])]);
}

function act_draw_state($b) {
  $room  = load_room_auth($b);
  $since = max(0, (int)($b['since'] ?? 0));
  $slice = array_slice($room['strokes'], $since);

  $base = ['phase'=>$room['phase'], 'drawer_id'=>$room['drawer_id']];

  // Check time-based auto-transition
  if ($room['phase'] === 'draw' && (time() - $room['phase_start']) >= DRAW_TIME) {
    transition_to_guess($room);
    save_room($room['code'], $room);
  }

  if ($room['phase'] === 'draw') {
    ok(array_merge($base, [
      'strokes' => $slice,
      'offset'  => $since,
      'word'    => ($b['player_id'] === $room['drawer_id']) ? $room['word'] : null,
    ]));
  }
  if ($room['phase'] === 'guess') {
    ok(array_merge($base, [
      'strokes'     => $slice,
      'offset'      => $since,
      'stroke_count'=> count($room['strokes']),
      'hint'        => make_hint($room['word'], $room['messages']),
    ]));
  }
  if ($room['phase'] === 'result') {
    ok(array_merge($base, result_payload($room)));
  }
  ok($base);
}

function act_end_draw($b) {
  $room = load_room_auth($b, true);
  if ($room['phase'] !== 'draw') ok(['ok'=>true]);
  transition_to_guess($room);
  save_room($room['code'], $room);
  ok(['ok'=>true]);
}

function act_send_guess($b) {
  $room  = load_room_auth($b);
  $pid   = $b['player_id'];
  $guess = trim(sanitize($b['guess'] ?? ''));
  if (!$guess) err('ไม่มีคำ');
  if ($room['phase'] !== 'guess') err('ไม่ใช่ช่วงเดา');
  if ($pid === $room['drawer_id']) err('คนวาดเดาไม่ได้');

  $pname  = $room['players'][$pid]['name'] ?? 'ผู้เล่น';
  $word   = $room['word'];
  $correct = mb_strtolower($guess) === mb_strtolower($word);

  if ($correct) {
    // Score based on remaining time
    $elapsed = time() - $room['phase_start'];
    $pts = max(50, 200 - $elapsed * 2);
    $room['players'][$pid]['score'] = ($room['players'][$pid]['score'] ?? 0) + (int)$pts;
    $room['messages'][] = ['author'=>$pname,'text'=>'✅ '.$pname.' เดาถูก!','type'=>'correct'];
    // End guess phase if everyone guessed
    $guessers = count($room['players']) - 1;
    $correct_msgs = count(array_filter($room['messages'], fn($m)=>$m['type']==='correct'));
    if ($correct_msgs >= $guessers) {
      transition_to_result($room);
    }
  } else {
    $room['messages'][] = ['author'=>$pname,'text'=>$guess,'type'=>'wrong'];
  }

  // Auto time-out
  if ($room['phase'] === 'guess' && (time() - $room['phase_start']) >= GUESS_TIME) {
    transition_to_result($room);
  }

  save_room($room['code'], $room);
  ok(['ok'=>true,'correct'=>$correct]);
}

function act_guess_state($b) {
  $room       = load_room_auth($b);
  $since_str  = max(0, (int)($b['since_stroke'] ?? 0));
  $since_msg  = max(0, (int)($b['since_msg']    ?? 0));

  // Auto time-out
  if ($room['phase'] === 'guess' && (time() - $room['phase_start']) >= GUESS_TIME) {
    transition_to_result($room);
    save_room($room['code'], $room);
  }

  $slice_s = array_slice($room['strokes'], $since_str);
  $slice_m = array_slice($room['messages'], $since_msg);

  if ($room['phase'] === 'result') {
    ok(array_merge(['phase'=>'result'], result_payload($room)));
  }

  ok([
    'phase'    => $room['phase'],
    'strokes'  => $slice_s,
    'offset'   => $since_str,
    'messages' => $slice_m,
    'hint'     => make_hint($room['word'], $room['messages']),
  ]);
}

function act_end_guess($b) {
  $room = load_room_auth($b, true);
  if ($room['phase'] !== 'guess') ok(['ok'=>true]);
  transition_to_result($room);
  save_room($room['code'], $room);
  ok(['ok'=>true]);
}

// ── Transitions ────────────────────────────────

function transition_to_guess(&$room) {
  $room['phase']       = 'guess';
  $room['phase_start'] = time();
  $room['messages']    = [];
}

function transition_to_result(&$room) {
  $room['phase']       = 'result';
  $room['phase_start'] = time();
}

function result_payload($room) {
  $scores = array_map(fn($p)=>['name'=>$p['name'],'score'=>$p['score']],
                      array_values($room['players']));
  return ['word'=>$room['word'],'scores'=>$scores];
}

// ── Hint system ────────────────────────────────
function make_hint($word, $messages) {
  $chars = preg_split('//u', $word, -1, PREG_SPLIT_NO_EMPTY);
  $n = count($chars);
  // Reveal 1 letter per 30s based on message count (simple reveal)
  $correct_count = count(array_filter($messages, fn($m)=>$m['type']==='correct'));
  // Reveal first char always, then reveal extra chars based on wrong guesses
  $wrong = count(array_filter($messages, fn($m)=>$m['type']==='wrong'));
  $reveal = min($n-1, 1 + intdiv($wrong, 5));
  $hint = '';
  foreach ($chars as $i=>$c) {
    if ($i === 0 || $i <= $reveal-1) $hint .= $c . ' ';
    else $hint .= '_ ';
  }
  return trim($hint);
}

// ── Room storage ───────────────────────────────

function room_file($code) {
  return DATA_DIR . 'room_' . preg_replace('/[^A-Z0-9]/','',$code) . '.json';
}
function load_room($code) {
  $f = room_file($code);
  if (!file_exists($f)) return null;
  return json_decode(file_get_contents($f), true);
}
function save_room($code, $room) {
  file_put_contents(room_file($code), json_encode($room), LOCK_EX);
}
function load_room_auth($b, $require_host = false) {
  $code = strtoupper(sanitize($b['code'] ?? ''));
  $pid  = sanitize($b['player_id'] ?? '');
  $room = load_room($code);
  if (!$room) err('ไม่พบห้อง');
  if (!isset($room['players'][$pid])) err('ไม่พบผู้เล่นนี้');
  if ($require_host && !$room['players'][$pid]['is_host']) err('ต้องเป็นเจ้าบ้าน');
  $room['_pid'] = $pid;
  return $room;
}

// ── Utils ──────────────────────────────────────

function gen_code() {
  do {
    $code = strtoupper(substr(str_shuffle('ABCDEFGHJKLMNPQRSTUVWXYZ23456789'), 0, 4));
  } while (file_exists(room_file($code)));
  return $code;
}
function gen_id() { return bin2hex(random_bytes(8)); }
function sanitize($s) { return htmlspecialchars(strip_tags((string)$s), ENT_QUOTES); }
function ok($data)  { echo json_encode($data); exit; }
function err($msg)  { http_response_code(400); echo json_encode(['error'=>$msg]); exit; }
