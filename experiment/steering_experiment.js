"use strict";
const config = window.SteeringExperimentConfig;
const $ = id => document.getElementById(id);
const canvas = $("canvas");
const ctx = canvas.getContext("2d");
const tau = 2 * Math.PI;
const modeNames = { scale: "スケール効果", position: "絶対位置" };
let session = null;
let attempt = null;
let path = null;
let trail = [];
let lockPending = false;
const settings = {};

function setMessage(message, error = false) {
  $("message").textContent = message;
  $("message").dataset.tone = error ? "error" : "info";
}

function numberList(id) {
  const tokens = $(id).value.split(",").map(value => value.trim());
  const values = tokens.map(Number);
  if (tokens.includes("") || values.some(v => !Number.isFinite(v) || v <= 0)
      || new Set(values).size !== values.length) {
    throw Error("各条件は、重複しない正の数を半角カンマで区切ってください。");
  }
  return values;
}

function readSettings() {
  const mode = $("mode").value;
  const lengths = numberList("lengths"), widths = numberList("widths");
  const scale = mode === "scale";
  const shapes = scale ? ["line", "circle"].filter(id => $(id).checked) : ["line"];
  const gains = scale ? numberList("gains") : [1];
  const blocks = $("blocks").valueAsNumber, repeats = $("repeats").valueAsNumber;
  const practice = Number($("practice").checked);
  if (!shapes.length) throw Error("経路形状を選択してください。");
  if (![blocks, repeats].every(v => Number.isInteger(v) && v >= 1 && v <= 100))
    throw Error("ブロック数・反復数は1〜100の整数にしてください。");
  if (shapes.includes("circle") && Math.min(...lengths) / Math.PI <= Math.max(...widths))
    throw Error("円形経路は内径が正になるよう A > πW にしてください。");
  if (scale && $("inputMode").value === "pointer" && gains.some(v => v < 1))
    throw Error("通常ポインタ方式では倍率を1以上にしてください。1未満には相対入力を選んでください。");
  const cells = scale ? 1 : 9;
  const total = lengths.length * widths.length * shapes.length * cells * gains.length * (practice + blocks * repeats);
  if (total > 50000) throw Error("条件数を減らしてください（試作版の上限は50,000試行）。");
  return { mode, lengths, widths, shapes, gains, blocks, repeats, practice, total,
    inputMode: scale ? $("inputMode").value : "native" };
}

function updateCount() {
  try {
    const s = readSettings();
    $("count").textContent = "予定 " + s.total + " 試行（練習を含む、やり直しを除く）";
    $("error").textContent = "";
  } catch (err) {
    $("count").textContent = "設定を確認してください。";
    $("error").textContent = err.message;
  }
}

let lastMode;
function switchMode() {
  if (lastMode) {
    settings[lastMode] = Object.fromEntries(["lengths", "widths", "blocks", "repeats"].map(k => [k, $(k).value]));
    settings[lastMode].practice = $("practice").checked;
  }
  const mode = $("mode").value, scale = mode === "scale";
  const defaults = settings[mode] || config[mode];
  for (const key of ["lengths", "widths", "blocks", "repeats"]) $(key).value = defaults[key];
  $("practice").checked = !!defaults.practice;
  $("scaleFields").hidden = !scale;
  $("description").textContent = scale
    ? "中央の経路は同じ大きさのまま、倍率ごとに必要な手の移動量が変わります。加速なし入力を使う場合は、ブラウザによるマウスの捕捉を許可してください。"
    : "画面を縦横に3等分し、各区画の中央に水平経路を提示します。ポインタは通常のマウス操作で動きます。";
  lastMode = mode;
  updateCount();
}

// 参照実装と同じ参加者IDを種にしたシャッフルを使う。
function seededShuffle(items, seedText) {
  let seed = 2166136261;
  for (let i = 0; i < seedText.length; i++) seed = Math.imul(seed ^ seedText.charCodeAt(i), 16777619);
  seed = seed || 1;
  const shuffled = items.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const j = Math.floor(((seed >>> 0) % 1000000) / 1000000 * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function buildSchedule(s, participant) {
  const trials = [], base = [];
  const cells = s.mode === "position" ? [0,1,2,3,4,5,6,7,8] : [4];
  for (const cell of cells) for (const shape of s.shapes)
    for (const amplitude of s.lengths) for (const width of s.widths)
      base.push({cell, shape, amplitude, width});
  const numericId = /^\d{1,12}$/.test(participant) ? Math.max(0, Number(participant) - 1) : null;
  const gains = numericId === null ? seededShuffle(s.gains, participant) :
    s.gains.map((_, i) => s.gains[(numericId + i) % s.gains.length]);
  for (const gain of gains) {
    const firstBlock = s.practice ? 0 : 1;
    for (let block = firstBlock; block <= s.blocks; block++) {
      const pool = [];
      for (const item of base) for (let i = 0; i < (block ? s.repeats : 1); i++)
        pool.push({ ...item, mode:s.mode, gain, block, phase: block ? "pilot" : "practice" });
      trials.push(...seededShuffle(pool, [participant,s.mode,gain,block].join("|")));
    }
  }
  return trials;
}

function geometry(trial, w, h) {
  const { cell, width, amplitude, shape } = trial;
  const cx = trial.mode === "scale" ? w / 2 : w * config.columns[cell % 3];
  const cy = trial.mode === "scale" ? h / 2 : h * config.rows[Math.floor(cell / 3)];
  const radius = amplitude / tau;
  const circle = shape === "circle";
  const entryX = circle ? cx : cx - amplitude / 2, exitX = cx + amplitude / 2;
  const entryY = circle ? cy - radius : cy;
  const startRadius = circle ? Math.min(11, radius * 0.18, width * .4) : Math.min(11, width * .4);
  const startX = circle ? cx - radius * Math.sin(.55) : entryX - 24;
  const startY = circle ? cy - radius * Math.cos(.55) : cy;
  const rx = circle ? radius + width / 2 : amplitude / 2;
  const ry = circle ? rx : width / 2;
  return { ...trial, cx, cy, radius, entryX, exitX, entryY, startX, startY, startRadius,
    left: Math.min(cx - rx, startX - startRadius), right: cx + rx,
    top: cy - ry, bottom: cy + ry };
}

function fits(p) {
  return p.left >= 4 && p.right <= innerWidth - 4 &&
    p.top > $("bar").getBoundingClientRect().bottom + 4 &&
    p.bottom < $("message").getBoundingClientRect().top - 4;
}

function prepare(message = "") {
  const t = session.trials[session.index];
  trail = [];
  path = geometry(t, session.w, session.h);
  const location = ["左上","上中央","右上","左中央","中央","右中央","左下","下中央","右下"][t.cell];
  const factor = session.mode === "scale" ? "S = " + t.gain : location;
  $("status").textContent = [modeNames[session.mode], session.participant, factor,
    t.shape === "line" ? "直線" : "円形", t.phase === "practice" ? "練習" : "ブロック " + t.block,
    (session.index + 1) + " / " + session.trials.length].join("　");
  setMessage(message || "緑の開始点を押したまま、入口線を右向きに横切ってください。");
  draw();
}

function draw() {
  const w = innerWidth, h = innerHeight, dpr = devicePixelRatio;
  if (canvas.width !== Math.round(w*dpr) || canvas.height !== Math.round(h*dpr)) {
    canvas.width = Math.round(w*dpr); canvas.height = Math.round(h*dpr);
  }
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,w,h);
  if (!path || session.paused || !sameViewport()) return;
  const {cx,cy,width,amplitude,radius,entryX,exitX,entryY,startX,startY,startRadius,shape} = path;
  ctx.lineWidth = 1.5; ctx.fillStyle = "#eaf1ff"; ctx.strokeStyle = "#2f68c7";
  ctx.beginPath();
  if (shape === "line") ctx.rect(entryX,cy-width/2,amplitude,width);
  else {
    ctx.arc(cx,cy,radius+width/2,0,tau);
    ctx.moveTo(cx+radius-width/2,cy);
    ctx.arc(cx,cy,radius-width/2,0,tau);
  }
  ctx.fill("evenodd"); ctx.stroke();
  function gate(x,y,color) {
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
    ctx.moveTo(x,y-width/2); ctx.lineTo(x,y+width/2); ctx.stroke();
  }
  gate(entryX,entryY,"#16794c");
  if (shape === "line") gate(exitX,cy,"#1f6feb");
  if (trail.length > 1) {
    ctx.save();
    ctx.strokeStyle = "#1f6feb"; ctx.lineWidth = 2;
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.beginPath(); ctx.moveTo(trail[0].x,trail[0].y);
    for (let i = 1; i < trail.length; i++) ctx.lineTo(trail[i].x,trail[i].y);
    ctx.stroke(); ctx.restore();
  }
  if (!attempt) {
    ctx.fillStyle = "#16794c"; ctx.beginPath(); ctx.arc(startX,startY,startRadius,0,tau); ctx.fill();
  } else {
    ctx.fillStyle = "#172033"; ctx.beginPath(); ctx.arc(attempt.point.x,attempt.point.y,3,0,tau); ctx.fill();
  }
}

function sameViewport() {
  return session.w === innerWidth && session.h === innerHeight && session.dpr === devicePixelRatio &&
    session.fullscreen === !!document.fullscreenElement;
}

function startSession(e) {
  e.preventDefault();
  try {
    const s = readSettings(), participant = $("participant").value.trim();
    if (!participant) throw Error("参加者IDを入力してください。");
    if (s.mode === "scale" && s.inputMode !== "pointer" && !canvas.requestPointerLock) throw Error("スケール実験にはPointer Lock対応ブラウザが必要です。");
    session = { ...s, participant, trials: buildSchedule(s,participant), index: 0, attemptNumber: 0,
      records: [], w: innerWidth, h: innerHeight, dpr: devicePixelRatio, fullscreen: !!document.fullscreenElement,
      id: new Date().toISOString(), paused: false, ended: false };
    $("setup").hidden = true; $("stage").hidden = false; $("pause").textContent = "休憩";
    // スクロールバーの消失後の表示サイズを記録する。
    session.w = innerWidth; session.h = innerHeight;
    prepare();
    const conditions = new Set();
    for (const t of session.trials) {
      const key = [t.shape,t.cell,t.amplitude,t.width].join("/");
      if (conditions.has(key)) continue;
      conditions.add(key);
      if (!fits(geometry(t,innerWidth,innerHeight))) throw Error("経路全体が画面に収まりません。全画面にするか、経路長・幅を小さくしてください。");
    }
  } catch (err) {
    session = path = null; $("setup").hidden = false; $("stage").hidden = true;
    $("error").textContent = err.message;
  }
}

function blend(p,q,f) {
  return {x:p.x+(q.x-p.x)*f, y:p.y+(q.y-p.y)*f, t:p.t+(q.t-p.t)*f};
}

function crossGate(p,q,x,y,width) {
  if (p.x >= x || q.x < x) return null;
  const hit = blend(p,q,(x-p.x)/(q.x-p.x));
  return Math.abs(hit.y-y) <= width/2 ? hit : null;
}

function angleChange(p,q,g) {
  const x=p.x-g.cx, y=p.y-g.cy, u=q.x-g.cx, v=q.y-g.cy;
  return Math.atan2(x*v-y*u,x*u+y*v);
}

// 線分全体を検査し、円の内側をイベント間で横切る逸脱も検出する。
function validSegment(p,q,g) {
  const tol = 1e-7;
  if (g.shape === "line") return [p,q].every(v =>
    v.x >= g.entryX-tol && v.x <= g.exitX+tol && Math.abs(v.y-g.cy) <= g.width/2+tol);
  const dx=q.x-p.x, dy=q.y-p.y, len=dx*dx+dy*dy;
  const f = len ? Math.max(0,Math.min(1,((g.cx-p.x)*dx+(g.cy-p.y)*dy)/len)) : 0;
  const nearest = blend(p,q,f);
  const dist = v => Math.hypot(v.x-g.cx,v.y-g.cy);
  return dist(nearest) >= g.radius-g.width/2-tol && Math.max(dist(p),dist(q)) <= g.radius+g.width/2+tol;
}

function addTrace(point) {
  const last = trail[trail.length-1];
  if (!last || point.x !== last.x || point.y !== last.y || point.t !== last.t)
    trail.push({...point});
}

function move(q) {
  const a = attempt;
  if (!a || !a.ready) return;
  let p = a.point;
  q.t = Math.max(p.t,q.t);
  a.point = q;
  if (a.entry === null) {
    const hit = crossGate(p,q,path.entryX,path.entryY,path.width);
    if (!hit) { addTrace(q); draw(); return; }
    a.entry = hit.t; p = hit;
    setMessage(path.shape === "circle" ? "時計回りに1周してください。" : "右側の出口線まで進んでください。");
  }
  let finish;
  if (path.shape === "line") finish = crossGate(p,q,path.exitX,path.cy,path.width);
  else {
    const hit = crossGate(p,q,path.cx,path.entryY,path.width);
    if (hit && a.angle + angleChange(p,hit,path) >= tau-1e-6) finish = hit;
  }
  if (!validSegment(p,finish || q,path)) { closeAttempt("wall",q); return; }
  addTrace(finish || q);
  if (finish) { closeAttempt("success",finish); return; }
  if (path.shape === "circle") {
    a.angle += angleChange(p,q,path);
    if (a.angle < -1e-6) { closeAttempt("reverse_entry",q); return; }
  }
  draw();
}

function releaseInput(a) {
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  if (canvas.hasPointerCapture(a.pointerId)) canvas.releasePointerCapture(a.pointerId);
}

async function startAttempt(e) {
  if (e.pointerType !== "mouse" || e.button !== 0 || !session || session.ended ||
      session.paused || attempt || lockPending || !sameViewport() || !fits(path)) return;
  if (Math.hypot(e.clientX-path.startX,e.clientY-path.startY) > path.startRadius) return;
  e.preventDefault();
  const a = { pointerId:e.pointerId, point:{x:e.clientX,y:e.clientY,t:e.timeStamp}, start:e.timeStamp,
    anchorX:e.clientX, anchorY:e.clientY, screenOffsetX:e.screenX-e.clientX, screenOffsetY:e.screenY-e.clientY,
    iso:new Date().toISOString(), entry:null, angle:0,
    ready:session.inputMode === "native" || session.inputMode === "pointer" };
  attempt = a;
  trail = [];
  addTrace(a.point);
  if (a.ready) {
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = "none";
    draw();
    return;
  }
  lockPending = true;
  try {
    const raw = session.inputMode === "raw";
    const request = raw ? canvas.requestPointerLock({unadjustedMovement:true}) : canvas.requestPointerLock();
    if (request && typeof request.then === "function") await request;
    else if (raw) throw Error("このブラウザでは加速なし入力の取得を確認できません。");
    // 旧式の標準入力APIでは pointerlockchange が取得の完了を知らせる。
    if (attempt === a && document.pointerLockElement === canvas) a.ready = true;
    if (attempt !== a && document.pointerLockElement === canvas) document.exitPointerLock();
    draw();
  } catch (err) {
    if (attempt === a) lockFailure(err.message);
  } finally {
    lockPending = false;
  }
}

function lockFailure(detail) {
  if (!attempt || attempt.ready) return;
  const a = attempt;
  attempt = null;
  trail = [];
  releaseInput(a);
  setMessage("マウスを捕捉できません。もう一度開始点を押すか、設定で「通常ポインタの変位」を選んでください。" + (detail || ""),true);
  draw();
}

function closeAttempt(reason, point = attempt?.point) {
  const a = attempt;
  if (!a) return;
  attempt = null;
  canvas.style.cursor = "";
  releaseInput(a);
  const success = reason === "success";
  if (a.ready) {
    addTrace(point);
    const elapsed = Math.max(0,point.t-a.start);
    const entry = a.entry === null ? null : a.entry-a.start;
    const row = {
      sessionId:session.id, participantId:session.participant, experimentMode:session.mode,
      phase:path.phase, block:path.block, conditionId:[path.shape,path.amplitude,path.width,path.gain,path.cell+1].join("_"),
      totalTrial:session.index+1, attemptNumber:++session.attemptNumber,
      shape:path.shape, width:path.width, amplitude:path.amplitude, steeringId:path.amplitude/path.width,
      gain:path.gain, inputMode:session.inputMode, gridRow:1+Math.floor(path.cell/3), gridColumn:1+path.cell%3,
      centerX:path.cx, centerY:path.cy, screenCenterX:path.cx+a.screenOffsetX, screenCenterY:path.cy+a.screenOffsetY,
      screenWidth:screen.width, screenHeight:screen.height, viewportWidth:session.w, viewportHeight:session.h,
      devicePixelRatio:session.dpr, fullscreen:session.fullscreen,
      startedAtIso:a.iso, endedAtIso:new Date().toISOString(), mtMs:elapsed,
      coreEntryMs:entry, coreExitMs:success ? elapsed : null, coreMtMs:success ? point.t-a.entry : null,
      success, countedAsTrial:success, deviated:reason === "wall" || reason === "reverse_entry",
      errorType:success ? "" : reason, endpointX:point.x, endpointY:point.y,
      trajectory:JSON.stringify(trail.map(p => ({x:p.x,y:p.y,elapsedMs:p.t-a.start})))
    };
    session.records.push(row);
  }
  if (success) {
    session.index++;
    session.attemptNumber = 0;
    if (session.index === session.trials.length) { endSession(); return; }
    prepare("通過成功。次の緑の開始点で押してください。");
  } else {
    const message = reason === "wall" || reason === "reverse_entry" ? "経路を逸脱しました。" : "試行を中断しました。";
    setMessage(message + " 同じ条件の緑の開始点からやり直してください。",true);
    draw();
  }
}

function cursorPoint(e) {
  const a = attempt, gain = path.gain;
  return { x:a.anchorX+(e.clientX-a.anchorX)*gain, y:a.anchorY+(e.clientY-a.anchorY)*gain, t:e.timeStamp };
}

function usesPointer() {
  return session.inputMode === "native" || session.inputMode === "pointer";
}

function nativeMove(e) {
  if (!attempt?.ready || !usesPointer() || e.pointerId !== attempt.pointerId) return;
  const samples = e.getCoalescedEvents?.() || [];
  for (const sample of samples.length ? samples : [e]) {
    if (!attempt) break;
    move(cursorPoint(sample));
  }
}

function lockedMove(e) {
  if (!attempt?.ready || session.mode !== "scale" || document.pointerLockElement !== canvas) return;
  const p = attempt.point;
  move({x:p.x+e.movementX*path.gain,y:p.y+e.movementY*path.gain,t:e.timeStamp});
}

function stopAt(reason, time) {
  if (attempt) closeAttempt(reason,{...attempt.point,t:time ?? performance.now()});
}

function pointerUp(e) {
  if (!attempt || e.pointerId !== attempt.pointerId || e.button !== 0) return;
  if (usesPointer()) move(cursorPoint(e));
  stopAt("early_release",e.timeStamp);
}

function saveCsv() {
  if (!session?.records.length) return;
  const columns = Object.keys(session.records[0]);
  function escape(value) {
    return '"' + String(value ?? "").replaceAll('"','""') + '"';
  }
  const lines = [columns.join(","),...session.records.map(row => columns.map(k => escape(row[k])).join(","))];
  const url = URL.createObjectURL(new Blob(["\uFEFF",lines.join("\r\n"),"\r\n"],{type:"text/csv;charset=utf-8"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = ["mouse_steering",session.mode,session.participant.replace(/[^\p{L}\p{N}_-]/gu,"_"),
    session.id.replace(/[:.]/g,"-")].join("_")+".csv";
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}

function endSession() {
  stopAt("session_end");
  session.ended = true;
  $("stage").hidden = true; $("done").hidden = false;
  $("doneTitle").textContent = session.index === session.trials.length ? "実験終了" : "途中終了";
  const count = session.records.length;
  $("summary").textContent = "完了 " + session.index + " / " + session.trials.length + " 試行、記録 " + count +
    " 件。" + (count ? " CSVのダウンロードを開始しました。" : "");
  $("export").disabled = count === 0;
  if (count) saveCsv();
}

function refreshViewport() {
  if (!session || session.ended) return;
  stopAt("viewport_change");
  if (!sameViewport()) setMessage("表示条件が変わりました。開始時のウィンドウ寸法・全画面状態に戻すと再開できます。",true);
  else if (!session.paused) prepare();
  draw();
}

$("gains").value = config.scale.gains;
for (const shape of ["line","circle"]) $(shape).checked = config.scale.shapes.includes(shape);
$("mode").addEventListener("change",switchMode);
$("form").addEventListener("input",updateCount);
$("form").addEventListener("submit",startSession);
$("fullscreen").onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { $("error").textContent = "全画面にできません。ブラウザの全画面操作も利用できます。"; }
};
document.addEventListener("fullscreenchange",() => {
  $("fullscreen").textContent = document.fullscreenElement ? "全画面を解除" : "全画面にする";
  refreshViewport();
});
$("save").onclick = () => {
  if (session.records.length) saveCsv();
  else setMessage("保存できる試行記録はまだありません。");
};
$("pause").onclick = () => {
  stopAt("pause"); session.paused = !session.paused;
  $("pause").textContent = session.paused ? "再開" : "休憩";
  if (session.paused) { setMessage("休憩中です。「再開」で同じ位置から続けます。"); draw(); }
  else refreshViewport();
};
$("end").onclick = endSession;
$("export").onclick = saveCsv;
$("back").onclick = () => {
  session = path = null; $("done").hidden = true; $("setup").hidden = false; updateCount();
};
canvas.addEventListener("pointerdown",startAttempt);
canvas.addEventListener("pointermove",nativeMove);
canvas.addEventListener("lostpointercapture",e => {
  if (attempt?.pointerId === e.pointerId && usesPointer()) stopAt("capture_lost",e.timeStamp);
});
document.addEventListener("mousemove",lockedMove);
document.addEventListener("pointerup",pointerUp);
document.addEventListener("pointercancel",e => { if (attempt?.pointerId === e.pointerId) stopAt("pointer_cancel",e.timeStamp); });
document.addEventListener("pointerlockchange",() => {
  if (document.pointerLockElement === canvas) {
    if (!attempt || session.mode !== "scale") document.exitPointerLock();
    else if (session.inputMode === "standard") attempt.ready = true;
  } else if (attempt?.ready && !usesPointer()) stopAt("lock_lost");
});
document.addEventListener("pointerlockerror",() => lockFailure(""));
window.addEventListener("blur",() => stopAt("window_blur"));
document.addEventListener("visibilitychange",() => { if (document.hidden) stopAt("page_hidden"); });
window.addEventListener("resize",refreshViewport);
window.addEventListener("beforeunload",e => {
  if (session?.records.length && !session.ended) { e.preventDefault(); e.returnValue = ""; }
});
switchMode();
