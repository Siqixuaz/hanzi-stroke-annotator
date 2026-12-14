'use strict';
const el = id => document.getElementById(id);
const viewport = el('viewport'), canvas = el('ink'), ctx = canvas.getContext('2d');
const sentenceInput = el('sentence');
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : null;
const referenceSource = 'wptt_reference';
const palette = ['#006e60', '#6344a8', '#16609b', '#a12b5b', '#786000', '#426727', '#ab3828', '#4c5771'];
const pages = [];
let page, selected = new Set(), groupIndex = -1, zoom = 1, transform, pointer, activeImports = false;
let frame;
const color = i => palette[i % palette.length];
function status(msg, error = false) {
  el('status').textContent = msg;
  el('status').classList.toggle('error', error);
}
function bounds(strokes) {
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const points of strokes) for (const p of points) {
    x = Math.min(x, p.x); y = Math.min(y, p.y);
    right = Math.max(right, p.x); bottom = Math.max(bottom, p.y);
  }
  return { x, y, right, bottom };
}
function ownership() {
  const owner = new Map();
  page.groups.forEach((g, i) => g.strokeIndices.forEach(s => owner.set(s, i)));
  return owner;
}
function formatIndices(sequence) {
  const values = [...sequence].sort((a, b) => a - b);
  const result = [];
  for (let i = 0; i < values.length; i++) {
    const start = values[i];
    while (values[i + 1] === values[i] + 1) i++;
    result.push(start === values[i] ? String(start + 1) : (start + 1) + '–' + (values[i] + 1));
  }
  return result.join(', ');
}
function sentenceLabels() {
  const text = sentenceInput.value;
  const characters = segmenter ? Array.from(segmenter.segment(text), part => part.segment) : Array.from(text);
  return characters.filter(character => !/^\s+$/u.test(character));
}
function renderSentence() {
  const groups = page?.groups.length ?? 0;
  const chars = sentenceLabels().length;
  const mismatch = chars > 0 && chars !== groups;
  const count = el('sentence-count');
  count.textContent = chars + ' 个字符 · ' + groups + ' 个字组' + (mismatch ? ' · 数量不符' : '');
  count.classList.toggle('error', mismatch);
  sentenceInput.disabled = !page;
  el('apply-sentence').disabled = !chars || mismatch;
}
function renderReference() {
  const note = el('reference-status');
  const plan = page && InkFiles.planReferenceLabels(page, page.groups);
  note.hidden = !plan;
  if (!plan) return;
  note.classList.toggle('error', ['invalid', 'cross', 'mismatch'].includes(plan.state));
  if (plan.state === 'invalid') {
    note.textContent = 'WPTT 的参考行归属不完整或有重复，请使用整句标注或手动填写。';
  } else if (plan.state === 'cross') {
    note.textContent = '第 ' + plan.group + ' 个字组跨越了 WPTT 参考行，请核对它的笔画。';
  } else if (plan.state === 'mismatch') {
    note.textContent = '第 ' + plan.line + ' 行参考转写有 ' + plan.count + ' 个字符，当前分了 ' +
      plan.actual + ' 组，请核对分组。';
  } else if (plan.state === 'pending') {
    note.textContent = 'WPTT 参考转写共 ' + plan.expected + ' 个字符。分组完成且各行字数一致后自动填入。';
  } else {
    const empty = page.groups.filter(group => !group.label).length;
    const manual = page.groups.filter((group, i) => group.label && group.label !== plan.labels[i]).length;
    note.textContent = 'WPTT 参考转写已对齐。' + (empty ? '还有 ' + empty + ' 组未填文字。' : '') +
      (manual ? '保留了 ' + manual + ' 组不同的手填文字。' : '');
  }
}
function renderPanel() {
  const n = selected.size, current = groupIndex >= 0;
  el('download').disabled = !page;
  el('dataset').disabled = !pages.length;
  ['fit', 'minus', 'plus', 'indices', 'pick-button'].forEach(id => { el(id).disabled = !page; });
  el('clear').disabled = !n && !current;
  el('label').disabled = !n && !current;
  el('create').disabled = !n;
  el('replace').hidden = !current;
  el('replace').disabled = !n;
  el('remove').disabled = !current;
  el('undo').disabled = !page?.undo.length;
  el('redo').disabled = !page?.redo.length;
  el('selection').textContent = n ? n + ' 笔 · ' + formatIndices(selected) : '尚未选择笔画';
  const assigned = page ? ownership().size : 0;
  el('progress').textContent = (page?.groups.length ?? 0) + ' 个字组 · ' + assigned + ' 笔已标记';
  el('remaining').textContent = page ? (page.strokes.length - assigned) + ' / ' + page.strokes.length + ' 笔待标记' : '';
  renderSentence();
  renderReference();
  const groupPane = el('groups');
  const scroll = groupPane.scrollTop;
  groupPane.replaceChildren(...(page?.groups ?? []).map((g, i) => {
    const button = document.createElement('button');
    button.className = 'group-row'; button.type = 'button';
    button.setAttribute('aria-pressed', String(i === groupIndex));
    const dot = document.createElement('span'), name = document.createElement('span'), count = document.createElement('span');
    dot.className = 'group-dot'; dot.style.backgroundColor = color(i);
    name.textContent = (i + 1) + ' · ' + (g.label || '无文字');
    count.textContent = g.strokeIndices.length + ' 笔';
    button.append(dot, name, count);
    button.onclick = () => {
      groupIndex = i;
      selected = new Set(g.strokeIndices);
      el('label').value = g.label;
      el('indices').value = '';
      focusIndices(selected, false);
      update();
      groupPane.children[i]?.focus({ preventScroll: true });
    };
    return button;
  }));
  groupPane.scrollTop = scroll;
}
function update() {
  renderPanel();
  if (!frame) frame = requestAnimationFrame(draw);
}
function draw() {
  frame = 0;
  if (!page) return;
  const { width, height, ratio, scale, left, top } = transform;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const X = p => left + (p.x - page.box.x) * scale;
  const Y = p => top + (p.y - page.box.y) * scale;
  const owner = ownership();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  function drawStroke(points, strokeColor, lineWidth) {
    ctx.strokeStyle = strokeColor; ctx.fillStyle = strokeColor; ctx.lineWidth = lineWidth;
    ctx.beginPath();
    if (points.every(p => p.x === points[0].x && p.y === points[0].y)) {
      ctx.arc(X(points[0]), Y(points[0]), lineWidth, 0, 2 * Math.PI);
      ctx.fill(); return;
    }
    points.forEach((p, i) => i ? ctx.lineTo(X(p), Y(p)) : ctx.moveTo(X(p), Y(p)));
    ctx.stroke();
  }
  page.strokes.forEach((points, i) => {
    if (!selected.has(i)) drawStroke(points, owner.has(i) ? color(owner.get(i)) : '#34494e', owner.has(i) ? 2.8 : 1.9);
  });
  selected.forEach(i => drawStroke(page.strokes[i], '#ad3e0b', 3.8));
  if (el('numbers').checked) {
    ctx.font = '11px system-ui';
    page.strokes.forEach((points, i) => {
      const x = X(points[0]) + 4, y = Y(points[0]) - 3;
      ctx.fillStyle = '#42585e'; ctx.fillText(String(i + 1), x, y);
    });
  }
  if (pointer?.drag) {
    const { start, end } = pointer;
    ctx.strokeStyle = '#ad3e0b'; ctx.fillStyle = 'rgba(173,62,11,.12)'; ctx.lineWidth = 1;
    ctx.fillRect(start.x, start.y, end.x - start.x, end.y - start.y);
    ctx.strokeRect(start.x, start.y, end.x - start.x, end.y - start.y);
  }
}
function resize() {
  if (!page) return;
  viewport.classList.toggle('zoomed', zoom > 1);
  viewport.style.setProperty('--ink-size', zoom * 100 + '%');
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const pad = 25, box = page.box;
  const dx = box.right - box.x, dy = box.bottom - box.y;
  const scale = Math.min(Math.max(1, width - 2 * pad) / (dx || dy / 10 || 1),
    Math.max(1, height - 2 * pad) / (dy || dx / 10 || 1));
  const ratio = Math.min(devicePixelRatio || 1, 4096 / Math.max(width, height));
  transform = { width, height, ratio, scale, left: (width - dx * scale) / 2, top: (height - dy * scale) / 2 };
  const pixelWidth = Math.max(1, Math.round(width * ratio));
  const pixelHeight = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  el('zoom').value = Math.round(zoom * 100) + '%';
  if (!frame) frame = requestAnimationFrame(draw);
}
function setZoom(z) {
  const x = (viewport.scrollLeft + viewport.clientWidth / 2) / transform.width;
  const y = (viewport.scrollTop + viewport.clientHeight / 2) / transform.height;
  zoom = Math.max(1, Math.min(5, z));
  resize();
  viewport.scrollTo(x * transform.width - viewport.clientWidth / 2, y * transform.height - viewport.clientHeight / 2);
}
function focusIndices(indices, enlarge) {
  if (!indices.size) return;
  const box = bounds([...indices].map(i => page.strokes[i]));
  if (enlarge && zoom < 2) setZoom(2);
  viewport.scrollTo(
    transform.left + ((box.x + box.right) / 2 - page.box.x) * transform.scale - viewport.clientWidth / 2,
    transform.top + ((box.y + box.bottom) / 2 - page.box.y) * transform.scale - viewport.clientHeight / 2);
}
function manualLabel(group, label) {
  const next = { ...group, label };
  delete next.labelSource;
  return next;
}
function alignReference(doc, groups) {
  const plan = InkFiles.planReferenceLabels(doc, groups);
  if (!plan) return { groups, filled: 0 };
  let filled = 0;
  let changed = false;
  const revised = groups.map((group, i) => {
    const fromReference = group.labelSource === referenceSource;
    if (plan.state !== 'ready') {
      if (!fromReference) return group;
      changed = true;
      return manualLabel(group, '');
    }
    const label = plan.labels[i];
    if (group.label === label || (group.label && !fromReference)) return group;
    changed = true;
    filled++;
    return { ...group, label, labelSource: referenceSource };
  });
  return { groups: changed ? revised : groups, filled };
}
function edit(groups, updateReference = false) {
  const result = updateReference ? alignReference(page, groups) : { groups, filled: 0 };
  page.undo.push(page.groups); page.redo.length = 0; page.groups = result.groups;
  resetPick(); update();
  return result.filled;
}
function history(from, to) {
  if (!page?.[from].length) return;
  page[to].push(page.groups); page.groups = page[from].pop();
  resetPick(); update(); status(from === 'undo' ? '已撤销上一次标记修改。' : '已重做上一次标记修改。');
}
function resetPick() {
  selected.clear(); groupIndex = -1; el('label').value = ''; el('indices').value = '';
}
function saveGroup(replace) {
  if (!selected.size) return;
  const owner = ownership(), target = replace ? groupIndex : -1;
  const conflicts = [...new Set([...selected].filter(i => owner.has(i) && owner.get(i) !== target).map(i => owner.get(i) + 1))];
  if (conflicts.length) { status('选择中包含第 ' + conflicts.join('、') + ' 组的笔画。请先调整或删除对应分组。', true); return; }
  const groups = [...page.groups];
  const previous = groups[target];
  const typed = el('label').value;
  const label = typed === previous?.label ? typed : typed.trim();
  const indices = [...selected].sort((a, b) => a - b);
  const changedStrokes = !previous || indices.length !== previous.strokeIndices.length ||
    indices.some((stroke, i) => stroke !== previous.strokeIndices[i]);
  const next = { ...(label === previous?.label ? previous : manualLabel(previous, label)), strokeIndices: indices };
  if (target >= 0) groups[target] = next;
  else groups.push(next);
  groups.sort((a, b) => a.strokeIndices[0] - b.strokeIndices[0]);
  const filled = edit(groups, changedStrokes);
  status((target >= 0 ? '已更新字组。' : '已标记一个字组。') +
    (filled ? '已从 WPTT 转写填入 ' + filled + ' 个字组。' : ''));
}
function selectPage(index) {
  page = pages[index];
  if (!page) return;
  sentenceInput.value = page.sentenceDraft;
  el('empty').hidden = true; canvas.hidden = false;
  resetPick(); pointer = null; zoom = 1;
  viewport.scrollTo(0, 0);
  const lines = el('lines');
  lines.replaceChildren(new Option('定位 WPTT 参考行', ''), ...page.lines.map((l, i) => new Option(
    '第 ' + (i + 1) + ' 行 · ' + l.text.slice(0, 36), String(i))));
  lines.hidden = !page.lines.length;
  el('pages').value = String(index);
  resize(); update();
  status(page.name + (page.annotation ? ' · 已载入已有标记' : ' · 原始笔迹') +
    (page.notes.length ? ' · ' + page.notes.join('，') : ''));
}
async function importFiles(files) {
  if (activeImports || !files.length) return;
  activeImports = true;
  const first = pages.length, errors = [];
  try {
    for (const file of files) {
      try {
        const doc = InkFiles.open(file.name, new Uint8Array(await file.arrayBuffer()));
        const aligned = alignReference(doc, doc.groups);
        const state = { ...doc, groups: aligned.groups, box: bounds(doc.strokes),
          undo: aligned.groups === doc.groups ? [] : [doc.groups], redo: [], saved: doc.groups, sentenceDraft: '' };
        pages.push(state);
        el('pages').add(new Option(file.name, String(pages.length - 1)));
      } catch (error) { errors.push(file.name + ' · ' + error.message); }
    }
    if (pages.length > first) {
      if (!first) el('pages').remove(0);
      el('pages').disabled = false;
      selectPage(first);
    }
    if (errors.length) status((pages.length - first) + ' 份已导入。' + errors.join('；'), true);
  } finally { activeImports = false; }
}
function localPoint(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}
function world(p) {
  return { x: page.box.x + (p.x - transform.left) / transform.scale,
    y: page.box.y + (p.y - transform.top) / transform.scale };
}
function distance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, size = dx * dx + dy * dy;
  const t = size ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / size)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
function intersects(a, b, r) {
  let lo = 0, hi = 1;
  for (const [origin, delta, min, max] of [[a.x,b.x-a.x,r.x,r.right],[a.y,b.y-a.y,r.y,r.bottom]]) {
    if (!delta) { if (origin < min || origin > max) return false; continue; }
    const first = (min - origin) / delta, last = (max - origin) / delta;
    lo = Math.max(lo, Math.min(first, last)); hi = Math.min(hi, Math.max(first, last));
    if (lo > hi) return false;
  }
  return true;
}
canvas.onpointerdown = e => {
  if (!page || e.button !== 0 || pointer) return;
  canvas.setPointerCapture(e.pointerId);
  pointer = { id: e.pointerId, start: localPoint(e), add: e.shiftKey || e.ctrlKey || e.metaKey };
};
canvas.onpointermove = e => {
  if (pointer?.id !== e.pointerId) return;
  pointer.end = localPoint(e);
  pointer.drag = pointer.drag || Math.hypot(pointer.end.x - pointer.start.x, pointer.end.y - pointer.start.y) > 5;
  if (pointer.drag && !frame) frame = requestAnimationFrame(draw);
};
canvas.onpointerup = e => {
  if (pointer?.id !== e.pointerId) return;
  const end = world(localPoint(e)), start = world(pointer.start);
  if (!pointer.add) selected.clear();
  if (pointer.drag) {
    const box = bounds([[start,end]]);
    page.strokes.forEach((s, i) => {
      if (s.some((p, j) => intersects(p, s[j - 1] ?? p, box))) selected.add(i);
    });
  } else {
    let best = 9 / transform.scale, index = -1;
    page.strokes.forEach((s, i) => {
      s.forEach((p, j) => {
        const d = distance(end, p, s[j - 1] ?? p);
        if (d <= best) { best = d; index = i; }
      });
    });
    if (index >= 0) {
      if (pointer.add && selected.has(index)) selected.delete(index);
      else selected.add(index);
    }
  }
  pointer = null; update();
};
canvas.onpointercancel = () => { pointer = null; update(); };
el('pick').onsubmit = e => {
  e.preventDefault();
  const tokens = el('indices').value.trim().split(/[\s,，、]+/), result = new Set();
  for (const token of tokens) {
    const parsed = /^(\d+)(?:[-–—~～](\d+))?$/.exec(token);
    const low = Number(parsed?.[1]), high = Number(parsed?.[2] ?? parsed?.[1]);
    if (!parsed || low < 1 || high < low || high > page.strokes.length) {
      status('请输入有效笔号或范围，例如 1–3, 7。', true); return;
    }
    for (let i = low; i <= high; i++) result.add(i - 1);
  }
  selected = result; focusIndices(selected, false); update(); status('已按笔号选择。');
  canvas.focus({ preventScroll: true });
};
function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
el('download').onclick = () => {
  try {
    download(new Blob([InkFiles.exportJson(page, page.groups)], { type: 'application/json' }), InkFiles.markedName(page.name));
    page.saved = page.groups; status('已发起本页 JSON 下载。');
  } catch (e) { status(e.message, true); }
};
el('dataset').onclick = () => {
  try {
    const items = pages.flatMap((p, i) => {
      const folder = String(i + 1).padStart(3, '0') + '/';
      const name = p.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
      return [['original/' + folder + name, p.bytes], ['annotated/' + folder + InkFiles.markedName(name), InkFiles.exportJson(p, p.groups)]];
    });
    download(InkFiles.zipFiles(items), 'handwriting-annotations.zip');
    pages.forEach(p => { p.saved = p.groups; });
    status('已发起数据集 ZIP 下载，包含 ' + pages.length + ' 份原件及标记副本。');
  } catch (e) { status(e.message, true); }
};
el('clear').onclick = () => { resetPick(); update(); };
el('create').onclick = () => saveGroup(false);
el('replace').onclick = () => saveGroup(true);
el('remove').onclick = () => {
  const filled = edit(page.groups.filter((_, i) => i !== groupIndex), true);
  status('已删除字组。' + (filled ? '已从 WPTT 转写填入 ' + filled + ' 个字组。' : ''));
};
el('undo').onclick = () => history('undo', 'redo');
el('redo').onclick = () => history('redo', 'undo');
sentenceInput.oninput = () => {
  if (!page) return;
  page.sentenceDraft = sentenceInput.value;
  renderSentence();
};
el('sentence-form').onsubmit = event => {
  event.preventDefault();
  const labels = sentenceLabels();
  if (!page || !labels.length || labels.length !== page.groups.length) return;
  if (page.groups.every((group, index) => group.label === labels[index])) {
    status('字组文字已与输入一致。');
    return;
  }
  edit(page.groups.map((group, index) => manualLabel(group, labels[index])));
  status('已按顺序填入 ' + labels.length + ' 个字组的文字。');
};
document.addEventListener('keydown', event => {
  if (!page || event.defaultPrevented || event.isComposing) return;
  const target = event.target;
  if (target instanceof HTMLElement &&
    (target.isContentEditable || target.closest('input, textarea, select'))) return;

  if (event.key === ' ' && !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && selected.size) {
    event.preventDefault();
    if (!event.repeat) saveGroup(groupIndex >= 0);
  } else if (event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey &&
    event.key.toLowerCase() === 'z' && page.undo.length) {
    event.preventDefault();
    if (!event.repeat) history('undo', 'redo');
  }
});
el('open').onclick = () => el('files').click();
el('files').onchange = e => { importFiles(Array.from(e.target.files)); e.target.value = ''; };
el('pages').onchange = e => selectPage(Number(e.target.value));
el('fit').onclick = () => { setZoom(1); viewport.scrollTo(0, 0); };
el('minus').onclick = () => setZoom(zoom / 1.35);
el('plus').onclick = () => setZoom(zoom * 1.35);
el('numbers').onchange = update;
el('lines').onchange = e => {
  if (e.target.value !== '') focusIndices(new Set(page.lines[Number(e.target.value)].indices), true);
};
viewport.ondragover = e => { e.preventDefault(); viewport.classList.add('dragging'); };
viewport.ondragleave = () => viewport.classList.remove('dragging');
viewport.ondrop = e => {
  e.preventDefault(); viewport.classList.remove('dragging');
  importFiles(Array.from(e.dataTransfer.files));
};
new ResizeObserver(resize).observe(viewport, { box: 'border-box' });
window.addEventListener('beforeunload', e => {
  if (pages.some(p => p.groups !== p.saved)) { e.preventDefault(); e.returnValue = ''; }
});
