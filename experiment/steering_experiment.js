"use strict";
const config = window.SteeringExperimentConfig;
const $ = id => document.getElementById(id);
const canvas = $("canvas");
const ctx = canvas.getContext("2d");
const tau = 2 * Math.PI;
const modeNames = { scale: "スケール効果", position: "絶対位置" };
const cellNames = ["左上","上中央","右上","左中央","中央","右中央","左下","下中央","右下"];
let session = null;
let review = null;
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
  const shapes = scale ? ["line", "circle"] : ["circle"];
  const blocks = $("blocks").valueAsNumber, repeats = $("repeats").valueAsNumber;
  const practice = Number($("practice").checked);
  if (![blocks, repeats].every(v => Number.isInteger(v) && v >= 1 && v <= 100))
    throw Error("ブロック数・反復数は1〜100の整数にしてください。");
  if (shapes.includes("circle") && Math.min(...lengths) / Math.PI <= Math.max(...widths))
    throw Error("円形経路は内径が正になるよう A > πW にしてください。");
  const cells = scale ? 1 : 9;
  const total = lengths.length * widths.length * shapes.length * cells * (practice + blocks * repeats);
  if (total > 50000) throw Error("条件数を減らしてください（試作版の上限は50,000試行）。");
  return { mode, lengths, widths, shapes, blocks, repeats, practice, total,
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
  $("previewPanel").hidden = scale;
  $("lengthLabel").textContent = scale ? "経路長 A（CSS px）" : "中心線の円周 A（CSS px）";
  $("description").textContent = scale
    ? "設定した長さと幅の経路が画面中央に現れます。直線は左から右に通り、円は時計回りに1周してください。"
    : "画面を縦横に3等分し、各区画の中央に円経路を提示します。通常のマウス操作で、円の上端の入口線から時計回りに1周してください。";
  lastMode = mode;
  updateCount();
  updatePreviewChoices();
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

// 参加者ごとの提示順を、従来の等倍条件と同じシャッフルの種で再現する。
function buildSchedule(s, participant) {
  const trials = [], base = [];
  const cells = s.mode === "position" ? [0,1,2,3,4,5,6,7,8] : [4];
  for (const cell of cells) for (const shape of s.shapes)
    for (const amplitude of s.lengths) for (const width of s.widths)
      base.push({cell, shape, amplitude, width});
  for (let block = s.practice ? 0 : 1; block <= s.blocks; block++) {
    const pool = [];
    for (const item of base) for (let i = 0; i < (block ? s.repeats : 1); i++)
      pool.push({ ...item, mode:s.mode, block, phase: block ? "pilot" : "practice" });
    trials.push(...seededShuffle(pool, [participant,s.mode,1,block].join("|")));
  }
  return trials;
}

function geometry(trial, w, h) {
  const { cell } = trial;
  const cx = trial.mode === "scale" ? w / 2 : w * config.columns[cell % 3];
  const cy = trial.mode === "scale" ? h / 2 : h * config.rows[Math.floor(cell / 3)];
  return pathAt(trial, cx, cy);
}

function pathAt(trial, cx, cy) {
  const { width, amplitude, shape } = trial;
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

const entryPrompt = "緑の開始点を押したまま、入口線を右向きに横切ってください。";

function trialStatus(participant, trial, index, total) {
  return [modeNames[trial.mode], participant, cellNames[trial.cell], trial.shape === "line" ? "直線" : "円形",
    trial.phase === "practice" ? "練習" : "ブロック " + trial.block, index + " / " + total].join("　");
}

function stageBounds() {
  return { left:4, right:innerWidth-4, top:$("bar").getBoundingClientRect().bottom+4,
    bottom:$("message").getBoundingClientRect().top-4 };
}

function positionBounds(participant, total, blocks) {
  const stage = $("stage"), status = $("status"), message = $("message");
  const oldStatus = status.textContent, oldMessage = message.textContent;
  stage.classList.add("measuring");
  const reviewing = !$("reviewActions").hidden;
  $("sessionActions").hidden = false;
  $("reviewActions").hidden = true;
  try {
    status.textContent = trialStatus(participant, {mode:"position", shape:"circle", cell:1, block:blocks}, total, total);
    message.textContent = entryPrompt;
    const bounds = stageBounds();
    message.textContent = "経路を逸脱しました。 同じ条件の緑の開始点からやり直してください。";
    bounds.bottom = Math.min(bounds.bottom, stageBounds().bottom);
    return bounds;
  } finally {
    stage.classList.remove("measuring");
    status.textContent = oldStatus;
    message.textContent = oldMessage;
    $("sessionActions").hidden = reviewing;
    $("reviewActions").hidden = !reviewing;
  }
}

function setupBounds() {
  const blocks = $("blocks").valueAsNumber || 1, repeats = $("repeats").valueAsNumber || 1;
  const total = 9 * $("previewLength").length * $("previewWidth").length * (blocks*repeats + Number($("practice").checked));
  return positionBounds($("participant").value.trim(), total, blocks);
}

function sizeLimits(bounds, width) {
  const horizontal = 2 * Math.min(...config.columns.map(v => Math.min(innerWidth*v-bounds.left, bounds.right-innerWidth*v)));
  const vertical = 2 * Math.min(...config.rows.map(v => Math.min(innerHeight*v-bounds.top, bounds.bottom-innerHeight*v)));
  const outer = Math.max(0, Math.min(Math.floor(horizontal), Math.ceil(vertical)-1));
  const maxA = Math.min(Math.floor((horizontal-width)*Math.PI), Math.ceil((vertical-width)*Math.PI)-1);
  return {horizontal, vertical, outer, maxA};
}

function viewportLabel() {
  return "表示領域 " + innerWidth + " × " + innerHeight + "、1区画 " +
    Number((innerWidth/3).toFixed(1)) + " × " + Number((innerHeight/3).toFixed(1)) + " CSS px";
}

function updatePreviewLimits(width, maxLength, maxWidth) {
  const {horizontal, vertical, outer, maxA} = sizeLimits(setupBounds(), width);
  let limit = viewportLabel() + "。\n9位置すべてで操作欄を避けて表示できる最大外径は " + outer + " px（整数指定）。";
  limit += maxA > Math.PI*width ? " 幅 " + width + " px での円周 A は最大 " + maxA + " px。"
    : " 幅 " + width + " px で実施できる整数の円周 A はありません。";
  const largest = maxLength/Math.PI + maxWidth;
  if (largest > horizontal || largest >= vertical) limit += " 入力した条件に、この画面の上限を超える組み合わせがあります。";
  $("previewLimits").textContent = limit;
}

function insideBounds(p, bounds) {
  return p.left >= bounds.left && p.right <= bounds.right && p.top > bounds.top && p.bottom < bounds.bottom;
}

function fits(p) {
  const bounds = p.mode === "position" && (review?.bounds || session?.bounds);
  return insideBounds(p, stageBounds()) && (!bounds || insideBounds(p, bounds));
}

function prepare(message = "") {
  const t = session.trials[session.index];
  trail = [];
  path = geometry(t, session.w, session.h);
  $("status").textContent = trialStatus(session.participant,t,session.index+1,session.trials.length);
  setMessage(message || entryPrompt);
  draw();
}

function draw() {
  const w = innerWidth, h = innerHeight, dpr = devicePixelRatio;
  if (canvas.width !== Math.round(w*dpr) || canvas.height !== Math.round(h*dpr)) {
    canvas.width = Math.round(w*dpr); canvas.height = Math.round(h*dpr);
  }
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,w,h);
  if (review && !path) {
    for (const course of review.courses) drawCourse(ctx, course);
    return;
  }
  if (!path || (!review && (session.paused || !sameViewport()))) return;
  drawCourse(ctx, path, trail, attempt?.point);
}

function drawCourse(ctx, course, points = [], cursor = null) {
  const {cx,cy,width,amplitude,radius,entryX,exitX,entryY,startX,startY,startRadius,shape} = course;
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
  if (points.length > 1) {
    ctx.save();
    ctx.strokeStyle = "#1f6feb"; ctx.lineWidth = 2;
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.beginPath(); ctx.moveTo(points[0].x,points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x,points[i].y);
    ctx.stroke(); ctx.restore();
  }
  if (!cursor) {
    ctx.fillStyle = "#16794c"; ctx.beginPath(); ctx.arc(startX,startY,startRadius,0,tau); ctx.fill();
  } else {
    ctx.fillStyle = "#172033"; ctx.beginPath(); ctx.arc(cursor.x,cursor.y,3,0,tau); ctx.fill();
  }
}

const previewCourses = new Map();
let previewSizes;

function setSizeChoices(id, values) {
  const select = $(id), previous = select.value;
  select.replaceChildren(...values.map(v => new Option(String(v), String(v))));
  if (values.includes(Number(previous))) select.value = previous;
}

function updatePreviewChoices() {
  if ($("previewPanel").hidden) return;
  try {
    const lengths = numberList("lengths"), widths = numberList("widths");
    setSizeChoices("previewLength", lengths);
    setSizeChoices("previewWidth", widths);
    previewSizes = { maxLength: Math.max(...lengths), maxWidth: Math.max(...widths) };
    $("previewChoice").hidden = lengths.length === 1 && widths.length === 1;
    updatePreview(true);
  } catch (err) {
    previewSizes = null;
    $("reviewOpen").disabled = true;
    $("previewChoice").hidden = $("previewScroll").hidden = true;
    $("previewDimensions").textContent = $("previewLimits").textContent = "";
    $("previewWarning").textContent = err.message;
  }
}

function updatePreview(resetScroll = false) {
  if (!previewSizes || $("previewPanel").hidden || $("setup").hidden) return;
  const amplitude = Number($("previewLength").value), width = Number($("previewWidth").value);
  const diameter = amplitude / Math.PI, outer = diameter + width;
  const {maxLength, maxWidth} = previewSizes;
  const cellSize = Math.min(innerWidth, innerHeight) / 3;
  const scroll = $("previewScroll");
  updatePreviewLimits(width, maxLength, maxWidth);
  const fmt = n => Number(n.toFixed(2));
  $("previewDimensions").textContent = "外径 " + fmt(outer) + " CSS px" +
    (diameter > width ? "　内径 " + fmt(diameter - width) + " CSS px" : "");
  scroll.hidden = diameter <= width;
  $("reviewOpen").disabled = scroll.hidden;
  if (scroll.hidden) {
    $("previewWarning").textContent = "この組み合わせでは内径が0以下です。円周を大きくするか、幅を小さくしてください。";
    return;
  }
  $("previewWarning").textContent = outer > cellSize ? "この円は3×3の区画の境界を越えます。" :
    maxLength / Math.PI + maxWidth > cellSize ? "指定した組み合わせの中に、3×3の区画の境界を越える円があります。" : "";
  if (!sizePreview("preview", {shape:"circle", amplitude, width}, resetScroll)) {
    scroll.hidden = true;
    $("reviewOpen").disabled = true;
    $("previewWarning").textContent = "この円の外径はブラウザが実寸表示できる大きさを超えています。";
  }
}

function sizePreview(id, trial, resetScroll) {
  const scroll = $(id + "Scroll"), surface = $(id + "Surface");
  const course = pathAt(trial, 0, 0);
  const w = Math.ceil(course.right - course.left) + 24, h = Math.ceil(course.bottom - course.top) + 24;
  surface.style.width = w + "px"; surface.style.height = h + "px";
  if (Math.abs(surface.offsetWidth - w) > 1 || Math.abs(surface.offsetHeight - h) > 1) return false;
  previewCourses.set(id, course);
  if (resetScroll) scroll.scrollTo(trial.shape === "line" ? 0 : (w - scroll.clientWidth) / 2, 0);
  drawPreview(id);
  return true;
}

function drawPreview(id) {
  const scroll = $(id + "Scroll"), course = previewCourses.get(id);
  if (!scroll.clientWidth || !scroll.clientHeight || !course) return;
  const surface = $(id + "Surface"), preview = $(id + "Canvas");
  const w = Math.min(surface.offsetWidth, scroll.clientWidth), h = Math.min(surface.offsetHeight, scroll.clientHeight);
  const dpr = devicePixelRatio, pixelW = Math.round(w * dpr), pixelH = Math.round(h * dpr);
  preview.style.width = w + "px"; preview.style.height = h + "px";
  if (preview.width !== pixelW || preview.height !== pixelH) {
    preview.width = pixelW; preview.height = pixelH;
  }
  const context = preview.getContext("2d");
  context.setTransform(dpr,0,0,dpr,0,0);
  context.clearRect(0,0,w,h);
  context.translate(12 - course.left - scroll.scrollLeft, 12 - course.top - scroll.scrollTop);
  drawCourse(context, course);
}

function updateScaleSizes(resetScroll = false) {
  const amplitude = Number($("sizeLength").value), width = Number($("sizeWidth").value);
  const diameter = amplitude / Math.PI;
  $("lineDimensions").textContent = "入口から出口まで " + amplitude + " CSS px　幅 " + width + " CSS px";
  $("circleDimensions").textContent = "中心線の円周 " + amplitude + " CSS px　幅 " + width +
    " CSS px　外径 " + Number((diameter + width).toFixed(2)) + " CSS px";
  for (const shape of ["line", "circle"]) {
    const scroll = $(shape + "Scroll");
    scroll.hidden = shape === "circle" && diameter <= width;
    if (scroll.hidden) {
      $("circleDimensions").textContent += "。内径が0以下です。設定で A > πW となる円周・幅を指定してください。";
    } else if (!sizePreview(shape, {shape, amplitude, width}, resetScroll)) {
      scroll.hidden = true;
      $(shape + "Dimensions").textContent += "。ブラウザが実寸表示できる大きさを超えています。";
    }
  }
}

function openScaleSizes() {
  try {
    const lengths = numberList("lengths"), widths = numberList("widths");
    setSizeChoices("sizeLength", lengths);
    setSizeChoices("sizeWidth", widths);
  } catch (err) {
    $("error").textContent = err.message;
    return;
  }
  $("setup").hidden = true;
  $("scaleSizePage").hidden = false;
  window.scrollTo(0, 0);
  updateScaleSizes(true);
  $("sizeLength").focus({preventScroll:true});
}

function leaveScaleSizes() {
  $("scaleSizePage").hidden = true;
  $("setup").hidden = false;
  $("scaleSizeOpen").focus();
}

function showReviewMap() {
  const previousCell = path?.cell ?? 4;
  stopAt("review_map");
  path = null; trail = [];
  $("reviewCells").hidden = false;
  $("reviewMap").hidden = true;
  review.bounds = setupBounds();
  const {amplitude, width} = review;
  const limits = sizeLimits(review.bounds, width);
  const maxA = limits.maxA > Math.PI * width ? limits.maxA + " px" : "該当なし";
  $("status").textContent = "配置確認（記録なし）　" + viewportLabel() +
    "　外径上限 " + limits.outer + " px・円周A上限 " + maxA + "（W=" + width + "）";
  const buttons = Array.from($("reviewCells").querySelectorAll("button"));
  review.courses = buttons.map(button => {
    const cell = Number(button.dataset.cell);
    const course = geometry({mode:"position", shape:"circle", amplitude, width, cell}, innerWidth, innerHeight);
    button.disabled = !insideBounds(course, review.bounds);
    button.textContent = button.disabled ? "表示範囲外" : "";
    return course;
  });
  const skipped = buttons.some(button => button.disabled);
  setMessage("円周A " + amplitude + "・幅W " + width + " CSS px。試走する位置を選んでください。" +
    (skipped ? "「表示範囲外」は画面端または操作欄にかかる位置です。" : ""));
  draw();
  const target = !buttons[previousCell].disabled ? buttons[previousCell] : buttons.find(b => !b.disabled);
  (target || $("reviewBack")).focus({preventScroll:true});
}

function openReview() {
  if ($("reviewOpen").disabled || $("mode").value !== "position") return;
  review = {amplitude:Number($("previewLength").value), width:Number($("previewWidth").value)};
  $("setup").hidden = $("sessionActions").hidden = true;
  $("stage").hidden = $("reviewActions").hidden = false;
  showReviewMap();
}

function selectReview(e) {
  const button = e.target.closest("button[data-cell]");
  if (!review || !button || button.disabled) return;
  path = review.courses[Number(button.dataset.cell)];
  $("reviewCells").hidden = true;
  $("reviewMap").hidden = false;
  $("status").textContent = "試走（記録なし）　" + cellNames[path.cell] + "　A " + path.amplitude + "・W " + path.width + " px";
  setMessage(entryPrompt);
  if (!fits(path)) {
    showReviewMap();
    setMessage("この位置では操作欄が円に重なります。別の位置を選んでください。",true);
    return;
  }
  draw();
  $("reviewMap").focus({preventScroll:true});
}

function leaveReview() {
  stopAt("review_end");
  review = path = null; trail = [];
  $("reviewCells").hidden = $("reviewActions").hidden = $("stage").hidden = true;
  $("sessionActions").hidden = $("setup").hidden = false;
  updatePreview();
  $("reviewOpen").focus({preventScroll:true});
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
    if (s.mode === "position") session.bounds = positionBounds(participant, s.total, s.blocks);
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
  if (e.pointerType !== "mouse" || e.button !== 0 || !path || attempt || lockPending || !fits(path)) return;
  if (!review && (!session || session.ended || session.paused || !sameViewport())) return;
  if (Math.hypot(e.clientX-path.startX,e.clientY-path.startY) > path.startRadius) return;
  e.preventDefault();
  const a = { pointerId:e.pointerId, point:{x:e.clientX,y:e.clientY,t:e.timeStamp}, start:e.timeStamp,
    screenOffsetX:e.screenX-e.clientX, screenOffsetY:e.screenY-e.clientY,
    iso:new Date().toISOString(), entry:null, angle:0,
    ready:usesPointer() };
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
  if (review) {
    const message = reason === "wall" || reason === "reverse_entry" ? "経路を逸脱しました。" : "試走を中断しました。";
    setMessage(success ? "1周完了。「9位置一覧」から別の位置も試せます。" : message + " 緑の開始点からやり直せます。", !success);
    draw();
    return;
  }
  if (a.ready) {
    addTrace(point);
    const elapsed = Math.max(0,point.t-a.start);
    const entry = a.entry === null ? null : a.entry-a.start;
    const row = {
      sessionId:session.id, participantId:session.participant, experimentMode:session.mode,
      phase:path.phase, block:path.block, conditionId:[path.shape,path.amplitude,path.width,1,path.cell+1].join("_"),
      totalTrial:session.index+1, attemptNumber:++session.attemptNumber,
      shape:path.shape, width:path.width, amplitude:path.amplitude, steeringId:path.amplitude/path.width,
      gain:1, inputMode:session.inputMode, gridRow:1+Math.floor(path.cell/3), gridColumn:1+path.cell%3,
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
  return { x:e.clientX, y:e.clientY, t:e.timeStamp };
}

function usesPointer() {
  return !!review || session.inputMode === "native" || session.inputMode === "pointer";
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
  if (!attempt?.ready || session?.mode !== "scale" || document.pointerLockElement !== canvas) return;
  const p = attempt.point;
  move({x:p.x+e.movementX,y:p.y+e.movementY,t:e.timeStamp});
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
  if (!$("scaleSizePage").hidden) { updateScaleSizes(); return; }
  if (review) { showReviewMap(); return; }
  if (!session || session.ended) { updatePreview(); return; }
  stopAt("viewport_change");
  if (!sameViewport()) setMessage("表示条件が変わりました。開始時のウィンドウ寸法・全画面状態に戻すと再開できます。",true);
  else if (!session.paused) prepare();
  draw();
}

$("scaleSizeOpen").onclick = openScaleSizes;
$("scaleSizeBack").onclick = leaveScaleSizes;
for (const id of ["sizeLength", "sizeWidth"]) $(id).onchange = () => updateScaleSizes(true);
$("mode").addEventListener("change",switchMode);
$("form").addEventListener("input",e => {
  updateCount();
  if (["lengths", "widths"].includes(e.target.id)) updatePreviewChoices();
  else if (["participant", "blocks", "repeats", "practice"].includes(e.target.id)) updatePreview();
});
$("previewChoice").addEventListener("change",() => updatePreview(true));
$("reviewOpen").onclick = openReview;
$("reviewCells").onclick = selectReview;
$("reviewMap").onclick = showReviewMap;
$("reviewBack").onclick = leaveReview;
for (const id of ["preview", "line", "circle"]) $(id + "Scroll").addEventListener("scroll",() => drawPreview(id));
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
  updatePreview();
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
    if (!attempt || session?.mode !== "scale") document.exitPointerLock();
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
