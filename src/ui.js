/*
 * 生态关卡视图：拖动寒潮/晚霜、推进开花季、查看年度物候带与当季输入。
 * 依赖 window.PhenoEngine / window.PhenoLevels（经典脚本加载，file:// 直接打开即可）。
 */
(function () {
  const E = window.PhenoEngine;
  const L = window.PhenoLevels;

  const COLORS = {
    coldSnap: '#4a7ddb', frostNight: '#8e44ad', warmSpell: '#e67e22', warmWinter: '#e78fb3',
    bloom: '#f2b632', bloomEdge: '#b8860b', invalid: '#c0392b',
    pollinator: 'rgba(39,116,174,0.20)', overlap: '#1e9e57',
    chillBase: 'rgba(74,125,219,0.10)', chillAcc: 'rgba(74,125,219,0.30)',
    release: '#7d3cff', tempCurve: '#c3ccd4', ink: '#23303d', muted: '#6b7a89'
  };
  const TYPE_NAME = {
    coldSnap: '寒潮（日均温+夜温同降，拖慢积温）',
    frostNight: '晚霜霜夜（只降夜间最低温，冻伤已开花序）',
    warmSpell: '暖段（加快当季积温）',
    warmWinter: '暖冬（削弱需冷量累积）'
  };
  const MONTHS = [[1, '1月'], [32, '2月'], [60, '3月'], [91, '4月'], [121, '5月'], [152, '6月'],
    [182, '7月'], [213, '8月'], [244, '9月'], [274, '10月'], [305, '11月'], [335, '12月']];

  const W = 1040, ML = 78, MR = 16, AXIS_H = 26, ROW_H = 128, LEGEND_H = 8;
  const xOf = day => ML + (day - 1) / (E.DAY_COUNT - 1) * (W - ML - MR);
  const dayOf = x => Math.round((x - ML) / (W - ML - MR) * (E.DAY_COUNT - 1)) + 1;

  const state = {
    levelId: 'valley-early-spring-late-frost',
    mode: 'A',
    yearIndex: 0,
    overrides: {},
    history: [],
    hits: [],
    drag: null,
    current: null,   // { result, inputs: {plotId: {plot, events}} }
    hover: null
  };

  const $ = id => document.getElementById(id);
  const canvas = $('mainCanvas');
  const ctx = canvas.getContext('2d');

  const level = () => L.byId[state.levelId];
  const yearConfig = () => level().years[state.yearIndex % level().years.length];

  function computeCurrent() {
    const lv = level();
    const result = E.computeYear(lv, state.yearIndex, { mode: state.mode, overrides: state.overrides });
    const inputs = {};
    for (const plot of lv.plots) {
      const climate = E.resolveClimate(plot, yearConfig(), state.overrides);
      inputs[plot.id] = { plot, events: climate.events.slice().sort((a, b) => a.start - b.start) };
    }
    state.current = { result, inputs };
  }

  // ---------- 主画布 ----------

  function drawMain() {
    const { result } = state.current;
    const lv = level();
    const H = AXIS_H + lv.plots.length * ROW_H + LEGEND_H;
    canvas.height = H;
    state.hits = [];
    ctx.clearRect(0, 0, W, H);
    ctx.font = '12px system-ui, sans-serif';

    // 月份轴
    ctx.fillStyle = COLORS.muted;
    ctx.strokeStyle = '#e3e9ef';
    ctx.textAlign = 'left';
    for (const [d, name] of MONTHS) {
      const x = xOf(d);
      ctx.beginPath(); ctx.moveTo(x, AXIS_H - 8); ctx.lineTo(x, H - LEGEND_H); ctx.stroke();
      ctx.fillText(name, x + 3, 14);
    }

    lv.plots.forEach((plot, i) => {
      const band = result.bands[i];
      const y0 = AXIS_H + i * ROW_H;
      drawPlotRow(plot, band, y0);
    });
  }

  function drawPlotRow(plot, band, y0) {
    const events = state.current.inputs[plot.id].events;
    const mainTop = y0 + 28, mainBot = y0 + ROW_H - 6;

    // 地块名与季结
    ctx.fillStyle = COLORS.ink;
    ctx.textAlign = 'left';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.fillText(plot.name, 6, y0 + 16);
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillStyle = band.seedSet > 0 ? COLORS.overlap : COLORS.invalid;
    ctx.fillText(`结种 ${band.seedSet}`, 6, y0 + 34);
    if (band.expectedSeedSet !== band.seedSet) {
      ctx.fillStyle = COLORS.muted;
      ctx.fillText(`期望 ${band.expectedSeedSet}`, 6, y0 + 50);
    }

    // 需冷季底纹与已积累段
    const chill = E.accumulateChill(band.temps, band.chillRequired);
    ctx.fillStyle = COLORS.chillBase;
    ctx.fillRect(xOf(305), mainTop, xOf(365) - xOf(305), mainBot - mainTop);
    ctx.fillRect(xOf(1), mainTop, xOf(90) - xOf(1), mainBot - mainTop);
    if (band.dormancyReleaseDay !== null) {
      ctx.fillStyle = COLORS.chillAcc;
      const r = band.dormancyReleaseDay;
      if (r >= 305) ctx.fillRect(xOf(305), mainTop, xOf(r) - xOf(305), mainBot - mainTop);
      else {
        ctx.fillRect(xOf(305), mainTop, xOf(365) - xOf(305), mainBot - mainTop);
        ctx.fillRect(xOf(1), mainTop, xOf(r) - xOf(1), mainBot - mainTop);
      }
    }

    // 温度曲线（日均温，-6..30℃ 映射到主泳道）
    ctx.strokeStyle = COLORS.tempCurve;
    ctx.beginPath();
    band.temps.forEach((t, idx) => {
      const x = xOf(t.day);
      const y = mainBot - ((t.mean + 6) / 36) * (mainBot - mainTop);
      idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke();

    // 访花窗口
    const pw = band.pollinatorWindow;
    ctx.fillStyle = COLORS.pollinator;
    ctx.fillRect(xOf(pw.start), mainTop, xOf(pw.end) - xOf(pw.start), mainBot - mainTop);
    state.hits.push({ kind: 'pollinator', plot, band, x0: xOf(pw.start), y0: mainTop, x1: xOf(pw.end), y1: mainBot });

    // 花期：候选轮廓 + 有效日实心 + 失效日红叉
    if (band.bloomWindow) {
      const bw = band.bloomWindow;
      const eff = new Set(band.effectiveBloomDays);
      const inv = new Set(band.frostInvalidatedDays);
      for (let d = bw.start; d <= bw.end; d++) {
        const x = xOf(d), wDay = xOf(d + 1) - xOf(d);
        if (eff.has(d)) {
          ctx.fillStyle = COLORS.bloom;
          ctx.fillRect(x, mainTop + 30, wDay, mainBot - mainTop - 44);
        }
        if (inv.has(d)) {
          ctx.strokeStyle = COLORS.invalid;
          ctx.beginPath();
          ctx.moveTo(x, mainTop + 30); ctx.lineTo(x + wDay, mainBot - 14);
          ctx.moveTo(x + wDay, mainTop + 30); ctx.lineTo(x, mainBot - 14);
          ctx.stroke();
        }
      }
      ctx.strokeStyle = COLORS.bloomEdge;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(xOf(bw.start), mainTop + 30, xOf(bw.end) - xOf(bw.start), mainBot - mainTop - 44);
      ctx.setLineDash([]);
      state.hits.push({ kind: 'bloom', plot, band, x0: xOf(bw.start), y0: mainTop + 26, x1: xOf(bw.end), y1: mainBot - 10 });
    }

    // 重叠日（可授粉）
    ctx.fillStyle = COLORS.overlap;
    for (const d of band.overlapDays) {
      ctx.fillRect(xOf(d), mainBot - 8, xOf(d + 1) - xOf(d), 8);
    }

    // 解除休眠标记
    if (band.dormancyReleaseDay !== null) {
      const x = xOf(band.dormancyReleaseDay);
      ctx.strokeStyle = COLORS.release;
      ctx.beginPath(); ctx.moveTo(x, mainTop); ctx.lineTo(x, mainBot); ctx.stroke();
      ctx.fillStyle = COLORS.release;
      ctx.fillText(`解除 ${band.dormancyReleaseDay}`, x + 3, mainTop + 12);
      state.hits.push({ kind: 'release', plot, band, x0: x - 4, y0: mainTop, x1: x + 4, y1: mainBot });
    }

    // 办法B：霜冻结算标记
    if (band.mode === 'B' && band.registeredAtDay !== null && band.bloomWindow) {
      const x = xOf(band.registeredAtDay);
      ctx.strokeStyle = COLORS.overlap;
      ctx.setLineDash([2, 2]);
      ctx.beginPath(); ctx.moveTo(x, mainTop); ctx.lineTo(x, mainBot); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = COLORS.overlap;
      ctx.fillText(`结算 ${band.registeredAtDay}`, x + 3, mainTop + 24);
    }

    // 事件块（可拖动）
    for (const ev of events) {
      const x = xOf(ev.start), wEv = xOf(ev.start + ev.length - 1) - xOf(ev.start) + 2;
      ctx.fillStyle = COLORS[ev.type] || '#999';
      roundRect(x, y0 + 4, Math.max(wEv, 10), 20, 4);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText((ev.label || ev.type) + (ev.draggable ? ' ↔' : ''), x + Math.max(wEv, 10) / 2, y0 + 18);
      ctx.textAlign = 'left';
      ctx.font = '12px system-ui, sans-serif';
      state.hits.push({ kind: 'event', plot, band, ev, x0: x, y0: y0 + 4, x1: x + Math.max(wEv, 10), y1: y0 + 24 });
    }

    // 诊断与计算依据
    let dy = mainBot - 2;
    ctx.fillStyle = COLORS.muted;
    ctx.fillText(band.basis, xOf(1), dy);
    for (const dg of band.diagnostics) {
      dy -= 14;
      ctx.fillStyle = COLORS.invalid;
      ctx.fillText(dg.message, xOf(1), dy);
    }
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // ---------- 年度物候带 ----------

  function advanceYear() {
    const { result, inputs } = state.current;
    state.history.unshift({
      n: state.yearIndex + 1,
      yearName: result.yearName,
      mode: state.mode,
      bands: result.bands,
      inputs
    });
    state.yearIndex++;
    computeCurrent();
    drawMain();
    renderStrips();
    updateYearLabel();
  }

  function renderStrips() {
    const box = $('strips');
    box.innerHTML = '';
    if (!state.history.length) {
      box.innerHTML = '<p class="hint">尚无记录。点击「推进开花季」结算当前季并生成物候带。</p>';
      return;
    }
    for (const rec of state.history) {
      const div = document.createElement('div');
      div.className = 'strip';
      const seeds = rec.bands.map(b => `${b.plotName} ${b.seedSet}`).join(' · ');
      div.innerHTML = `<div class="head">第${rec.n}年 · ${rec.yearName} · 办法${rec.mode}　<span class="hint">结种：${seeds}</span></div>` +
        `<div class="basis">${rec.bands[0].basis}</div>`;
      const cv = document.createElement('canvas');
      cv.width = 960; cv.height = rec.bands.length * 18 + 6;
      div.appendChild(cv);
      drawStrip(cv, rec);
      div.addEventListener('click', () => showYearDetail(rec));
      box.appendChild(div);
    }
  }

  function drawStrip(cv, rec) {
    const c = cv.getContext('2d');
    const sx = day => 90 + (day - 1) / (E.DAY_COUNT - 1) * (cv.width - 100);
    rec.bands.forEach((band, i) => {
      const y = 3 + i * 18, h = 12;
      c.font = '11px system-ui, sans-serif';
      c.fillStyle = COLORS.ink;
      c.textAlign = 'left';
      c.fillText(band.plotName, 4, y + 10);
      // 需冷季
      c.fillStyle = COLORS.chillBase;
      c.fillRect(sx(305), y, sx(365) - sx(305), h);
      c.fillRect(sx(1), y, sx(90) - sx(1), h);
      // 访花窗口
      c.fillStyle = COLORS.pollinator;
      c.fillRect(sx(band.pollinatorWindow.start), y, sx(band.pollinatorWindow.end) - sx(band.pollinatorWindow.start), h);
      // 有效花期
      c.fillStyle = COLORS.bloom;
      for (const d of band.effectiveBloomDays) c.fillRect(sx(d), y, sx(d + 1) - sx(d) + 0.5, h);
      // 失效花序
      c.fillStyle = COLORS.invalid;
      for (const d of band.frostInvalidatedDays) c.fillRect(sx(d), y, sx(d + 1) - sx(d) + 0.5, h);
      // 重叠
      c.fillStyle = COLORS.overlap;
      for (const d of band.overlapDays) c.fillRect(sx(d), y + h - 3, sx(d + 1) - sx(d) + 0.5, 3);
      // 解除标记
      if (band.dormancyReleaseDay !== null) {
        c.strokeStyle = COLORS.release;
        c.beginPath(); c.moveTo(sx(band.dormancyReleaseDay), y); c.lineTo(sx(band.dormancyReleaseDay), y + h); c.stroke();
      }
    });
  }

  // ---------- 详情面板 ----------

  function rows(obj) {
    return Object.entries(obj).map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
  }

  function diagHtml(band) {
    if (!band.diagnostics.length) return '<p class="ok">无诊断：当季收支与模型一致。</p>';
    return band.diagnostics.map(d => `<p class="diag">${d.message}</p>`).join('');
  }

  function showHitDetail(hit) {
    const { plot, band } = hit;
    const el = $('detail');
    if (hit.kind === 'bloom') {
      el.innerHTML = `<h3>${plot.name} · 开花窗口（差异点输入）</h3><table>` + rows({
        '休眠解除日': band.dormancyReleaseDay === null ? '未解除' : `第 ${band.dormancyReleaseDay} 日`,
        '需冷量': `${band.chillUnits.toFixed(1)} / ${band.chillRequired}`,
        '积温需求': `${band.gddRequired}（基温 ${plot.baseTemp}℃）`,
        '达到时累积': band.gddAtBloom != null ? band.gddAtBloom.toFixed(1) : '-',
        '前季积温（真值/估计）': `${plot.prevSeasonGDD} / ${plot.prevSeasonGDDEstimate != null ? plot.prevSeasonGDDEstimate : plot.prevSeasonGDD}`,
        '候选花序（登记）': band.registeredCandidates,
        '花期': `${band.bloomWindow.start}–${band.bloomWindow.end}`,
        '有效 / 失效天数': `${band.effectiveBloomDays.length} / ${band.frostInvalidatedDays.length}`,
        '访花重叠天数': band.overlapDays.length,
        '结实 / 结种': `${band.fruitSet} / ${band.seedSet}`
      }) + `</table>${diagHtml(band)}<p class="hint">${band.basis}</p>`;
    } else if (hit.kind === 'event') {
      const ev = hit.ev;
      el.innerHTML = `<h3>${plot.name} · ${ev.label || ev.type}</h3><table>` + rows({
        '类型': TYPE_NAME[ev.type] || ev.type,
        '起止日': `第 ${ev.start} – ${ev.start + ev.length - 1} 日`,
        '变温幅度': `${ev.delta} ℃`,
        '只影响夜温': ev.nightOnly ? '是（辐射霜夜）' : '否',
        '可拖动': ev.draggable ? '是，按住左右拖动改日期' : '否',
        '花序受害阈值': `${plot.frostThreshold} ℃（日最低温）`,
        '当季失效花序日': band.frostInvalidatedDays.length ? band.frostInvalidatedDays.join('、') : '无'
      }) + `</table>${diagHtml(band)}`;
    } else if (hit.kind === 'pollinator') {
      const pw = band.pollinatorWindow;
      el.innerHTML = `<h3>${plot.name} · 访花者到场区间</h3><table>` + rows({
        '到场窗口': `第 ${pw.start} – ${pw.end} 日`,
        '驱动因素': '光周期（不随寒潮/暖冬移动）',
        '与有效花期重叠': `${band.overlapDays.length} 天`,
        '结实 / 结种': `${band.fruitSet} / ${band.seedSet}`
      }) + `</table>${diagHtml(band)}`;
    } else if (hit.kind === 'release') {
      el.innerHTML = `<h3>${plot.name} · 休眠解除</h3><table>` + rows({
        '解除日': `第 ${band.dormancyReleaseDay} 日`,
        '需冷量': `${band.chillUnits.toFixed(1)} / ${band.chillRequired}`,
        '说明': '需冷量达标才解除休眠；此后当季积温才开始决定开花。暖冬会削弱需冷量累积。'
      }) + `</table>`;
    }
  }

  function showYearDetail(rec) {
    const el = $('detail');
    const parts = rec.bands.map(band => {
      const input = rec.inputs[band.plotId];
      const evList = input.events.map(ev =>
        `${ev.label || ev.type}：第${ev.start}–${ev.start + ev.length - 1}日 ${ev.delta}℃`).join('<br>') || '无事件';
      return `<h3>${band.plotName}</h3><table>` + rows({
        '当季事件': evList,
        '需冷量': `${band.chillUnits.toFixed(1)} / ${band.chillRequired}`,
        '积温需求': band.gddRequired,
        '前季积温（真值/估计）': `${input.plot.prevSeasonGDD} / ${input.plot.prevSeasonGDDEstimate != null ? input.plot.prevSeasonGDDEstimate : input.plot.prevSeasonGDD}`,
        '解除 / 始花': `${band.dormancyReleaseDay} / ${band.bloomStart}`,
        '失效 / 重叠': `${band.frostInvalidatedDays.length} / ${band.overlapDays.length} 天`,
        '结种（期望）': `${band.seedSet}（${band.expectedSeedSet}）`
      }) + `</table>${diagHtml(band)}`;
    });
    el.innerHTML = `<h3>第${rec.n}年 · ${rec.yearName} · 当季起效的栖地条件</h3>` +
      `<p class="hint">${rec.bands[0].basis}</p>` + parts.join('');
  }

  function showDefaultDetail() {
    $('detail').innerHTML = '<h3>操作</h3>' +
      '<p>拖动事件块（寒潮 / 晚霜）改变其日期，物候带实时重算。</p>' +
      '<p>点击花期、事件块、访花窗口或解除标记，可查看该差异点的相关输入。</p>' +
      '<p>「推进开花季」结算当前季并生成年度物候带；点击物候带可回看当季起效的栖地条件。</p>';
  }

  // ---------- 交互 ----------

  function hitAt(x, y) {
    for (let i = state.hits.length - 1; i >= 0; i--) {
      const h = state.hits[i];
      if (x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1) return h;
    }
    return null;
  }

  canvas.addEventListener('pointerdown', e => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const hit = hitAt(x, y);
    if (hit && hit.kind === 'event' && hit.ev.draggable) {
      state.drag = { hit, startX: x, origStart: hit.ev.start, moved: false };
      canvas.setPointerCapture(e.pointerId);
    } else if (hit) {
      state.drag = { hit, startX: x, origStart: null, moved: false };
    }
  });

  canvas.addEventListener('pointermove', e => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    if (state.drag && state.drag.origStart !== null) {
      const ev = state.drag.hit.ev;
      const dDay = dayOf(x) - dayOf(state.drag.startX);
      if (dDay !== 0) state.drag.moved = true;
      const newStart = Math.max(1, Math.min(E.DAY_COUNT - ev.length + 1, state.drag.origStart + dDay));
      if (newStart !== ev.start) {
        const pid = state.drag.hit.plot.id;
        state.overrides[pid] = state.overrides[pid] || {};
        state.overrides[pid][ev.id] = { start: newStart };
        computeCurrent();
        drawMain();
      }
      canvas.style.cursor = 'ew-resize';
      return;
    }
    const hit = hitAt(x, y);
    canvas.style.cursor = hit ? (hit.kind === 'event' && hit.ev.draggable ? 'ew-resize' : 'pointer') : 'default';
  });

  canvas.addEventListener('pointerup', e => {
    if (!state.drag) return;
    const drag = state.drag;
    state.drag = null;
    if (!drag.moved) showHitDetail(drag.hit);
    else {
      const rect = canvas.getBoundingClientRect();
      const hit = hitAt(e.clientX - rect.left, e.clientY - rect.top);
      if (hit) showHitDetail(hit);
    }
  });

  function updateYearLabel() {
    const lv = level();
    const replay = state.yearIndex >= lv.years.length ? '（重演气候）' : '';
    $('yearLabel').textContent = `当前：第${state.yearIndex + 1}年 · ${yearConfig().name}${replay}`;
  }

  function resetAll() {
    state.yearIndex = 0;
    state.overrides = {};
    state.history = [];
    computeCurrent();
    drawMain();
    renderStrips();
    updateYearLabel();
    showDefaultDetail();
  }

  // ---------- 启动 ----------

  function init() {
    const sel = $('levelSelect');
    for (const lv of L.levels) {
      const opt = document.createElement('option');
      opt.value = lv.id;
      opt.textContent = lv.name;
      sel.appendChild(opt);
    }
    sel.value = state.levelId;
    sel.addEventListener('change', () => { state.levelId = sel.value; resetAll(); });
    document.querySelectorAll('input[name="mode"]').forEach(r =>
      r.addEventListener('change', () => {
        state.mode = r.value;
        computeCurrent();
        drawMain();
      }));
    $('advanceBtn').addEventListener('click', advanceYear);
    $('resetBtn').addEventListener('click', resetAll);

    $('legend').innerHTML = [
      ['coldSnap', '寒潮（可拖）'], ['frostNight', '晚霜（可拖）'], ['warmSpell', '暖段'], ['warmWinter', '暖冬'],
      ['bloom', '有效花期'], ['invalid', '花序失效'], ['pollinator', '访花窗口'], ['overlap', '可授粉重叠'],
      ['release', '解除休眠'], ['chillAcc', '需冷积累']
    ].map(([k, name]) =>
      `<span><span class="chip" style="background:${COLORS[k]}"></span>${name}</span>`).join('');

    resetAll();
  }

  init();
})();
