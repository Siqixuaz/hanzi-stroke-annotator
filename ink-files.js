(function (root) {
  'use strict';
  const key = 'manual_character_annotation';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const encoder = new TextEncoder();
  const own = (o, k) => !!o && Object.hasOwn(o, k);
  const fail = msg => { throw new Error(msg); };
  const coords = p => Number.isFinite(p?.x) && Number.isFinite(p?.y);
  function splitPoints(points, recover, notes) {
    const strokes = [];
    let active;
    for (const [i, point] of points.entries()) {
      const codes = ['dotType', 'dot_type'].filter(k => own(point, k)).map(k => point[k]);
      if (!codes.length || typeof point?.type === 'number') codes.push(point?.type);
      const code = codes[0];
      if (!coords(point) || ![0, 1, 2].includes(code) || codes.some(n => n !== code))
        fail('第 ' + (i + 1) + ' 个点的坐标或抬落笔事件无效。');
      if (code === 0) {
        if (active) {
          if (!recover) fail('点序列中有未结束的笔画。');
          strokes.push(active); notes.add('缺失抬笔，按下次落笔分开');
        }
        active = [];
      }
      if (!active) {
        if (!recover) fail('点序列缺少落笔事件。');
        if (code === 2) { notes.add('孤立抬笔事件保留在原始数据'); continue; }
        notes.add('保留缺少起始落笔的轨迹片段'); active = [];
      }
      active.push(point);
      if (code === 2) { strokes.push(active); active = null; }
    }
    if (active) {
      if (!recover) fail('点序列最后一笔缺少抬笔事件。');
      strokes.push(active); notes.add('保留尚未收到抬笔的末笔');
    }
    return strokes;
  }
  function readWptt(bytes) {
    if (bytes.length > 8 * 1024 * 1024) fail('WPTT 文件超过 8 MiB。');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 0;
    function take(n) {
      if (n < 0 || offset + n > bytes.length) fail('WPTT 文件不完整。');
      const at = offset; offset += n; return at;
    }
    const u16 = () => view.getUint16(take(2), true);
    const u32 = () => view.getUint32(take(4), true);
    const raw = n => { const at = take(n); return bytes.subarray(at, at + n); };
    const ascii = n => String.fromCharCode(...raw(n).subarray(0, 20)).split('\0')[0];
    const head = u32();
    if (head < 55 || head > bytes.length || ascii(8) !== 'WPTT') fail('WPTT 文件头无效。');
    take(head - 54);
    const code = ascii(20), width = u16(), type = ascii(20);
    if (code !== 'GB' || width !== 2 || type !== 'short') fail('仅支持 CASIA GB/short 格式的 WPTT。');
    if (u32() !== bytes.length - head) fail('WPTT 样本长度不符。');
    take(4);
    const count = u32();
    if (!count || count > Math.floor((bytes.length - offset) / 6)) fail('WPTT 笔画数量无效。');
    const strokes = Array.from({ length: count }, () => {
      const size = u16();
      if (!size) fail('WPTT 含空笔画。');
      return Array.from({ length: size }, () => ({ x: u16(), y: u16() }));
    });
    const lineCount = u16(), gb = new TextDecoder('gb18030');
    if (lineCount > Math.floor((bytes.length - offset) / 4)) fail('WPTT 参考行数量无效。');
    const lines = Array.from({ length: lineCount }, () => {
      const indices = Array.from({ length: u16() }, u16);
      if (indices.some(i => i >= count)) fail('WPTT 参考笔画索引越界。');
      const label = raw(u16() * 2);
      const labels = [];
      for (let i = 0; i < label.length; i += 2) {
        const a = label[i], b = label[i + 1];
        labels.push(a < 128 && b === 0 ? String.fromCharCode(a) :
          a === 255 && b === 255 ? '�' : gb.decode(label.subarray(i, i + 2)));
      }
      return { indices, labels, text: labels.join('') };
    });
    if (offset !== bytes.length) fail('WPTT 末尾存在未解析数据。');
    return { strokes, lines };
  }
  function checkAnnotation(value, count) {
    if (!value || value.version !== 1 || value.strokeIndexBase !== 0 ||
      value.strokeCount !== count || !Array.isArray(value.groups)) fail('标记版本或笔画总数不匹配。');
    const used = new Set();
    return value.groups.map(g => {
      if (!g || typeof g.label !== 'string' || !Array.isArray(g.strokeIndices) || !g.strokeIndices.length)
        fail('标记分组无效。');
      const indices = g.strokeIndices.map(i => {
        if (!Number.isInteger(i) || i < 0 || i >= count || used.has(i))
          fail('标记内有重复或越界的笔画索引。');
        used.add(i); return i;
      });
      return { ...g, strokeIndices: indices.sort((a, b) => a - b) };
    });
  }
  function open(name, bytes) {
    let raw = '', data, strokes, lines = [], kind, wrapper = '';
    const notes = new Set();
    if (/\.wptt$/i.test(name)) {
      ({ strokes, lines } = readWptt(bytes));
      kind = 'wptt';
    } else if (/\.json$/i.test(name)) {
      raw = decoder.decode(bytes);
      data = JSON.parse(raw);
      if (data?.format === 'wptt') {
        if (typeof data.content_base64 !== 'string' || data.content_base64.length > 11184812 ||
          !/^[A-Za-z0-9+/]*={0,2}$/.test(data.content_base64) || data.content_base64.length % 4)
          fail('WPTT 封装缺少有效的 Base64 数据。');
        ({ strokes, lines } = readWptt(Uint8Array.from(atob(data.content_base64), c => c.charCodeAt(0))));
        kind = 'wptt';
      } else if (own(data, 'strokes') || (Array.isArray(data) && data.every(v => own(v, 'points')))) {
        const entries = Array.isArray(data) ? data : data.strokes;
        if (!Array.isArray(entries)) fail('strokes 必须是数组。');
        strokes = entries.map(s => s?.points); wrapper = 'strokes'; kind = 'json';
      } else if (own(data, 'wordPoints')) {
        strokes = data.wordPoints; kind = 'json';
      } else if (own(data, 'points') || Array.isArray(data)) {
        const points = Array.isArray(data) ? data : data.points;
        if (!Array.isArray(points)) fail('points 必须是数组。');
        strokes = splitPoints(points, data?.boundary_policy === 'recover_live', notes); wrapper = 'points'; kind = 'json';
      } else fail('找不到可标记的笔画轨迹。支持 strokes、wordPoints 和带抬落笔事件的 points。');
      if (kind === 'json' && Array.isArray(data?.source_metadata?.reference_lines)) {
        lines = data.source_metadata.reference_lines.filter(l => Array.isArray(l?.stroke_indices) &&
          l.stroke_indices.every(i => Number.isInteger(i) && i >= 0 && i < strokes?.length))
          .map(l => ({ indices: l.stroke_indices, text: String(l.text ?? '') }));
      }
    } else fail('请选择 .json 或 .wptt 文件。');
    if (!Array.isArray(strokes) || !strokes.length) fail('文件没有可标记的笔画。');
    strokes.forEach((s, i) => {
      if (!Array.isArray(s) || !s.length || !s.every(coords)) fail('第 ' + (i + 1) + ' 笔缺少有效轨迹坐标。');
    });
    const annotation = own(data, key) ? data[key] : undefined;
    const groups = annotation !== undefined ? checkAnnotation(annotation, strokes.length) : [];
    return { name, bytes, raw, arrayInput: Array.isArray(data), wrapper, kind, strokes, lines, notes: [...notes], annotation, groups };
  }
  function planReferenceLabels(page, groups) {
    if (page.kind !== 'wptt' || !page.lines.length) return null;
    const owners = new Map();
    let expected = 0;
    for (const [row, line] of page.lines.entries()) {
      expected += line.labels.length;
      if (!line.indices.length || !line.labels.length) return { state: 'invalid' };
      for (const stroke of line.indices) {
        if (owners.has(stroke)) return { state: 'invalid' };
        owners.set(stroke, row);
      }
    }
    if (owners.size !== page.strokes.length) return { state: 'invalid' };
    const rows = page.lines.map(() => ({ groups: [], strokes: 0 }));
    let assigned = 0;
    for (const [index, group] of groups.entries()) {
      const row = owners.get(group.strokeIndices[0]);
      if (group.strokeIndices.some(stroke => owners.get(stroke) !== row))
        return { state: 'cross', group: index + 1 };
      rows[row].groups.push({ index, firstStroke: group.strokeIndices[0] });
      rows[row].strokes += group.strokeIndices.length;
      assigned += group.strokeIndices.length;
    }
    for (const [row, line] of page.lines.entries()) {
      const actual = rows[row].groups.length;
      const count = line.labels.length;
      if (actual > count || (rows[row].strokes === line.indices.length && actual !== count))
        return { state: 'mismatch', line: row + 1, count, actual };
    }
    if (assigned !== page.strokes.length) return { state: 'pending', expected };
    // The WPTT reference gives a line label sequence. Within each line,
    // identify the writing order by the first stroke index of each group.
    const labels = new Array(groups.length);
    page.lines.forEach((line, row) => {
      const ordered = rows[row].groups.sort((a, b) => a.firstStroke - b.firstStroke);
      ordered.forEach((group, i) => { labels[group.index] = line.labels[i]; });
    });
    return { state: 'ready', labels };
  }
  function base64(bytes) {
    let text = '';
    for (let i = 0; i < bytes.length; i += 32768)
      text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(text);
  }
  // Replace only the annotation value. The other JSON tokens retain their original spelling.
  function annotationSpan(raw) {
    const tokens = /"(?:\\[\s\S]|[^"\\])*"|[[\]{}:,]|[^\s"[\]{}:,]+/g;
    let match, depth = 0, previous, start, result;
    while ((match = tokens.exec(raw))) {
      const token = match[0];
      if (depth === 1 && start !== undefined && (token === ',' || token === '}')) {
        result = [start, match.index]; start = undefined;
      }
      if (depth === 1 && start === undefined && token === ':' && previous?.[0][0] === '"' &&
          JSON.parse(previous[0]) === key) start = tokens.lastIndex;
      if (token === '[' || token === '{') depth++;
      if (token === ']' || token === '}') depth--;
      previous = match;
    }
    return result;
  }
  function exportJson(page, groups, now = new Date().toISOString()) {
    const annotation = {
      ...page.annotation, version: 1, strokeIndexBase: 0, strokeCount: page.strokes.length,
      sourceFile: page.annotation?.sourceFile ?? page.name, updatedAt: now, groups
    };
    checkAnnotation(annotation, page.strokes.length);
    const encoded = JSON.stringify(annotation);
    const field = JSON.stringify(key) + ':' + encoded;
    if (!page.raw) return JSON.stringify({ format: 'wptt', content_base64: base64(page.bytes), [key]: annotation });
    if (page.arrayInput) return '{' + JSON.stringify(page.wrapper) + ':' + page.raw + ',' + field + '}';
    if (page.annotation !== undefined) {
      const [start, end] = annotationSpan(page.raw);
      return page.raw.slice(0, start) + encoded + page.raw.slice(end);
    }
    const end = page.raw.lastIndexOf('}');
    return page.raw.slice(0, end) + ',' + field + page.raw.slice(end);
  }
  function markedName(name) {
    return name.replace(/(?:\.marked)?\.(?:wptt|json)$/i, '') + '.marked.json';
  }
  const crcTable = Uint32Array.from({ length: 256 }, (_, x) => {
    for (let i = 0; i < 8; i++) x = (x >>> 1) ^ (x & 1 ? 0xedb88320 : 0);
    return x >>> 0;
  });
  function zipFiles(entries) {
    if (entries.length > 65535) fail('ZIP 文件项过多。');
    const data = [], directory = [];
    let offset = 0, centralSize = 0;
    function header(size, signature) {
      const a = new Uint8Array(size), v = new DataView(a.buffer);
      v.setUint32(0, signature, true);
      return [a, v];
    }
    for (const [name, input] of entries) {
      const bytes = typeof input === 'string' ? encoder.encode(input) : input;
      const filename = encoder.encode(name);
      if (filename.length > 65535 || offset + bytes.length + filename.length + 30 >= 0xffffffff)
        fail('ZIP 超过可下载的大小。');
      let crc = 0xffffffff;
      for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
      crc = (crc ^ 0xffffffff) >>> 0;
      const [local, a] = header(30, 0x04034b50), [central, b] = header(46, 0x02014b50);
      a.setUint16(4, 20, true); b.setUint16(4, 20, true); b.setUint16(6, 20, true);
      a.setUint16(6, 0x800, true); b.setUint16(8, 0x800, true);
      a.setUint16(12, 0x21, true); b.setUint16(14, 0x21, true);
      a.setUint32(14, crc, true); b.setUint32(16, crc, true);
      a.setUint32(18, bytes.length, true); b.setUint32(20, bytes.length, true);
      a.setUint32(22, bytes.length, true); b.setUint32(24, bytes.length, true);
      a.setUint16(26, filename.length, true); b.setUint16(28, filename.length, true);
      b.setUint32(42, offset, true);
      data.push(local, filename, bytes); directory.push(central, filename);
      offset += local.length + filename.length + bytes.length;
      centralSize += central.length + filename.length;
    }
    if (offset + centralSize + 22 >= 0xffffffff) fail('ZIP 超过可下载的大小。');
    const [end, v] = header(22, 0x06054b50);
    v.setUint16(8, entries.length, true); v.setUint16(10, entries.length, true);
    v.setUint32(12, centralSize, true); v.setUint32(16, offset, true);
    return new Blob([...data, ...directory, end], { type: 'application/zip' });
  }
  const api = { open, exportJson, markedName, planReferenceLabels, zipFiles };
  if (typeof module !== 'undefined') module.exports = api;
  else root.InkFiles = api;
})(globalThis);
