/*
 * 挑战工作台 UI：
 *  - 选择素材包与天气轨迹局面，运行霜冻预报/迁移一局；
 *  - 回拨天气重放：已开放批次锁定原结局，不能再次获得收益；
 *  - 逐日观察错开花期的一年；
 *  - 替换制作源稿中的一项输入，重新生成并展示引用链如何传到年度物候带；
 *  - 可从暖冬接早春寒潮边界样例回到初始样例。
 * 依赖 window 上的 PhenoEngine / PhenoAssets / PhenoSources / PhenoRelocation / PhenoDaily。
 */
(function () {
  const E = window.PhenoEngine;
  const Assets = window.PhenoAssets;
  const S = window.PhenoSources;
  const R = window.PhenoRelocation;
  const D = window.PhenoDaily;

  const CW = 1040, CL = 60, CR = 16;
  const cx = day => CL + (day - 1) / (E.DAY_COUNT - 1) * (CW - CL - CR);

  const C = {
    frost: '#8e44ad', bloom: '#f2b632', damaged: '#c0392b', pollinator: 'rgba(39,116,174,0.20)',
    migrated: '#1e9e57', locked: '#7d3cff', forecast: '#d35400', ink: '#23303d', muted: '#6b7a89', grid: '#e3e9ef'
  };

  const ui = {
    packId: Assets.packs[0].id,
    sessionId: null,
    workingPack: null,   // 可能含 _revisions 的源稿
    lastSession: null,   // 最近一局结果
    lastInput: null,
    series: null,
    dayIndex: 0
  };

  const $ = id => document.getElementById(id);
  const pack = () => Assets.byId[ui.packId];
  const currentPack = () => ui.workingPack || pack();
  const sessionId = () => $('sessionSelect').value;

  function relocationInput(packObj, sid, action, moveCount) {
    const lv = S.buildLevelFromPack(packObj);
    const homePiece = packObj.pieces.find(p => p.kind === 'home');
    const refugePiece = packObj.pieces.find(p => p.kind === 'refuge');
    return {
      homePlot: lv.plots.find(p => p.id === homePiece.id),
      homeClimate: S.resolvePackClimate(packObj, sid, homePiece.id, null),
      refugePlot: lv.plots.find(p => p.id === refugePiece.id),
      refugeClimate: S.resolvePackClimate(packObj, sid, refugePiece.id, null),
      action,
      moveCount
    };
  }

  // ---------- 选择器 ----------

  function initSelectors() {
    const packSel = $('packSelect');
    packSel.innerHTML = '';
    for (const p of Assets.packs) {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.name;
      packSel.appendChild(o);
    }
    packSel.value = ui.packId;
    packSel.addEventListener('change', () => {
      ui.packId = packSel.value;
      ui.workingPack = null;
      fillSessions();
      fillPieces();
      ui.lastSession = null;
      ui.lastInput = null;
      $('replayBtn').disabled = true;
      drawClusters(null);
      renderLedger(null);
      $('sessionSummary').textContent = pack().description;
      buildSeries();
    });
    fillSessions();
    $('sessionSelect').addEventListener('change', () => {
      ui.lastSession = null;
      $('replayBtn').disabled = true;
      drawClusters(null);
      renderLedger(null);
      buildSeries();
    });
  }

  function fillSessions() {
    const sel = $('sessionSelect');
    sel.innerHTML = '';
    for (const s of pack().sessions) {
      const o = document.createElement('option');
      o.value = s.id;
      o.textContent = s.name;
      sel.appendChild(o);
    }
    ui.sessionId = sel.value;
  }

  function fillPieces() {
    const pieceSel = $('pieceSelect');
    pieceSel.innerHTML = '';
    for (const piece of currentPack().pieces) {
      const o = document.createElement('option');
      o.value = piece.id;
      o.textContent = `${piece.name}（${piece.id}）`;
      pieceSel.appendChild(o);
    }
    fillPieceEvents();
  }

  function fillPieceEvents() {
    const piece = currentPack().pieces.find(p => p.id === $('pieceSelect').value);
    const evSel = $('pieceEventSelect');
    evSel.innerHTML = '';
    for (const ev of piece.climate.events || []) {
      const o = document.createElement('option');
      o.value = ev.id;
      o.textContent = `${ev.label || ev.type}（${ev.id}，现起始日 ${ev.start}）`;
      evSel.appendChild(o);
    }
    const first = piece.climate.events && piece.climate.events[0];
    $('pieceEventStart').value = first ? first.start : 1;
  }

  // ---------- 运行一局 ----------

  function runOne() {
    const sid = sessionId();
    const action = $('actionSelect').value;
    const moveCount = Math.max(0, parseInt($('moveCount').value, 10) || 0);
    const input = relocationInput(currentPack(), sid, action, moveCount);
    const result = R.runRelocation(input);
    ui.lastSession = result;
    ui.lastInput = input;
    $('replayBtn').disabled = false;
    renderSummary(result);
    drawClusters(result);
    renderLedger(result);
    buildSeries();
  }

  function renderSummary(result) {
    if (!result.forecast) {
      $('sessionSummary').textContent = '本局面无霜冻预报对象（霜窗未进入花期前后 30 天）。';
      return;
    }
    const f = result.forecast;
    $('sessionSummary').innerHTML =
      `预报第 <b>${f.forecastDay}</b> 日发布，威胁霜窗第 ${f.window.start}–${f.window.end} 日（来源事件 ${f.window.sourceEventId || '—'}）；` +
      `候选 ${result.quota.eligibleUnopened + result.quota.openExcluded} 簇，已开放不可迁移 <b>${result.quota.openExcluded}</b> 簇，` +
      `可迁移名额 <b>${result.quota.total}</b>（庇护地上限 ${result.quota.destinationCap}）；本局实际迁移 ${result.moved.length} 簇，` +
      `总结实 <b>${result.totalSeeds}</b> 粒。${result.replayed ? '　【已回拨重放：锁定批次保持原结局】' : ''}`;
  }

  // ---------- 花簇画布 ----------

  function drawClusters(result) {
    const cv = $('clusterCanvas');
    const c = cv.getContext('2d');
    c.clearRect(0, 0, CW, cv.height);
    c.font = '12px system-ui, sans-serif';
    c.fillStyle = C.muted;
    c.textAlign = 'left';
    for (let d = 1; d <= 365; d += 30) {
      const x = cx(d);
      c.strokeStyle = C.grid;
      c.beginPath(); c.moveTo(x, 10); c.lineTo(x, cv.height - 30); c.stroke();
      c.fillText(`${d}日`, x + 2, 12);
    }
    if (!result) {
      c.fillStyle = C.muted;
      c.fillText('选择素材包与局面后点击「运行一局」。', CL, 70);
      return;
    }
    const homeId = result.clusters[0].homePlotId;
    const homeBand = result.bands[homeId];

    // 访花窗口（原栖地）
    const pw = homeBand.pollinatorWindow;
    c.fillStyle = C.pollinator;
    c.fillRect(cx(pw.start), 24, cx(pw.end) - cx(pw.start), 90);

    if (result.forecast) {
      const w = result.forecast.window;
      c.fillStyle = C.frost;
      c.fillRect(cx(w.start), 24, cx(w.end + 1) - cx(w.start), 90);
      c.fillStyle = C.forecast;
      const fx = cx(result.forecast.forecastDay);
      c.strokeStyle = C.forecast;
      c.setLineDash([5, 4]);
      c.beginPath(); c.moveTo(fx, 20); c.lineTo(fx, 118); c.stroke();
      c.setLineDash([]);
      c.fillText(`预报 ${result.forecast.forecastDay}`, fx + 3, 20);
    }

    // 花簇：上排原栖地，下排庇护地；颜色按状态
    const clusters = result.clusters;
    clusters.forEach((cl, i) => {
      const x = cx(cl.openDay);
      const refuge = cl.locationPlotId !== homeId;
      const y = refuge ? 88 : 40;
      let color = C.bloom;
      if (cl.damaged) color = C.damaged;
      else if (cl.status === 'migrated' || refuge) color = C.migrated;
      if (cl.locked) color = C.locked;
      c.fillStyle = color;
      c.fillRect(x - 2, y, 4, 26);
    });

    const legend = [
      [C.bloom, '健康花簇'], [C.migrated, '迁移花簇'], [C.damaged, '霜损花簇'],
      [C.locked, '已开放·回拨锁定'], [C.frost, '霜窗'], [C.forecast, '预报日']
    ];
    let lx = CL;
    c.font = '11px system-ui, sans-serif';
    for (const [color, name] of legend) {
      c.fillStyle = color;
      c.fillRect(lx, cv.height - 18, 12, 10);
      c.fillStyle = C.ink;
      c.fillText(name, lx + 16, cv.height - 9);
      lx += 16 + c.measureText(name).width + 18;
    }
  }

  // ---------- 账本与下季地块 ----------

  function renderLedger(result) {
    const box = $('ledgerBox');
    if (!result) { box.innerHTML = ''; return; }
    const rows = result.ledger.map(l =>
      `<tr><td>${l.plotName}</td><td>${l.total}</td><td>${l.openAtForecast}</td><td>${l.unopened}</td>` +
      `<td>${l.movedAway}</td><td>${l.received}</td><td>${l.damaged}</td><td>${l.fruited}</td>` +
      `<td>${l.surviving}</td><td>${l.seeds}</td></tr>`).join('');
    const plots = result.nextSeasonPlots.map(p =>
      `<span class="${p.available ? 'available' : 'unavailable'}">${p.plotName}：${p.available ? '下季可用' : '下季不可用'}</span>` +
      `<span class="hint">（${p.reason}）</span>`).join('　');
    box.innerHTML =
      '<table><tr><th>地块</th><th>总簇数</th><th>预报时已开放</th><th>未开放</th><th>迁出</th><th>接收</th>' +
      '<th>霜损</th><th>结实簇</th><th>存活</th><th>结种</th></tr>' + rows + '</table>' +
      `<p style="margin:8px 0 0">${plots}</p>`;
  }

  // ---------- 回拨重放 ----------

  function replay() {
    if (!ui.lastSession) return;
    // 回拨到该包的第一个局面（通常是「霜在花前」气候），操作沿用原局
    const firstSid = currentPack().sessions[0].id;
    const input = relocationInput(currentPack(), firstSid, ui.lastSession.action, ui.lastSession.moved.length);
    const replayed = R.replaySession(ui.lastSession, input);
    ui.lastSession = replayed;
    ui.lastInput = input;
    renderSummary(replayed);
    drawClusters(replayed);
    renderLedger(replayed);
    buildSeries();
  }

  // ---------- 逐日观察 ----------

  function buildSeries() {
    const lv = S.buildLevelFromPack(currentPack());
    const sid = sessionId();
    const yearIndex = Math.max(0, currentPack().sessions.findIndex(s => s.id === sid));
    const homePiece = currentPack().pieces.find(p => p.kind === 'home');
    ui.series = D.daySeries(lv, yearIndex, homePiece.id);
    ui.dayIndex = 0;
    drawDaily();
  }

  function drawDaily() {
    const s = ui.series;
    if (!s) return;
    const cv = $('dailyCanvas');
    const c = cv.getContext('2d');
    c.clearRect(0, 0, CW, cv.height);
    c.font = '11px system-ui, sans-serif';
    for (let d = 1; d <= 365; d += 30) {
      const x = cx(d);
      c.strokeStyle = C.grid;
      c.beginPath(); c.moveTo(x, 8); c.lineTo(x, cv.height - 24); c.stroke();
      c.fillStyle = C.muted;
      c.textAlign = 'left';
      c.fillText(`${d}`, x + 1, 12);
    }
    const top = 20, h = 60;
    s.days.forEach(d => {
      const x = cx(d.day);
      if (d.pollinatorPresent) { c.fillStyle = C.pollinator; c.fillRect(x, top, 2, h); }
      if (d.frost) { c.fillStyle = C.frost; c.fillRect(x, top, 2, h); }
      if (d.inBloom) { c.fillStyle = d.inflorescenceDamaged ? C.damaged : C.bloom; c.fillRect(x, top + 30, 2, h - 30); }
      if (d.pollinationOverlap) { c.fillStyle = C.migrated; c.fillRect(x, cv.height - 26, 2, 8); }
    });
    const cur = s.days[ui.dayIndex];
    const x = cx(cur.day);
    c.strokeStyle = C.ink;
    c.beginPath(); c.moveTo(x, top - 4); c.lineTo(x, cv.height - 14); c.stroke();

    const tags = [];
    if (cur.dormancyRelease) tags.push('休眠解除');
    if (cur.bloomStart) tags.push('始花');
    if (cur.frost) tags.push('霜日');
    if (cur.inBloom) tags.push(cur.inflorescenceDamaged ? '花期·花序受损' : '花期内');
    if (cur.pollinatorPresent) tags.push('访花者在场');
    if (cur.pollinationOverlap) tags.push('可授粉重叠');
    const mismatch = D.mismatchSummary(s);
    $('dayLabel').innerHTML =
      `第 <b>${cur.day}</b> 日｜日均 ${cur.meanTemp}℃ 夜最低 ${cur.minTemp}℃｜积温累计 ${cur.gddCum}` +
      `｜${tags.join('、') || '无物候事件'}` +
      `　<span class="hint">全年错位：花期 ${mismatch.bloomDays} 天，重叠 ${mismatch.overlapDays} 天（${mismatch.note}）</span>`;
  }

  // ---------- 源件替换 ----------

  function replaceOne() {
    const pieceId = $('pieceSelect').value;
    const eventId = $('pieceEventSelect').value;
    const start = Math.max(1, Math.min(E.DAY_COUNT, parseInt($('pieceEventStart').value, 10) || 1));
    const { pack: nextPack, revision } = S.replaceEvent(currentPack(), pieceId, eventId, { start });
    ui.workingPack = nextPack;
    ui.lastSession = null;
    $('replayBtn').disabled = true;

    const baseLv = S.buildLevelFromPack(pack());
    const changedLv = S.buildLevelFromPack(nextPack);
    const yearIndex = Math.max(0, nextPack.sessions.findIndex(s => s.id === sessionId()));
    const diff = S.diffBands(baseLv, changedLv, yearIndex);
    const trace = S.traceEvent(changedLv, pieceId, eventId);
    const traceText = trace.chain.map(st => `  ${st.step}. ${st.from}${st.to ? ' → ' + st.to : ''}`).join('\n');
    const bandText = diff.changedBands.length
      ? diff.changedBands.map(d =>
          `${d.plotName} 物候带变化：` + d.changes.map(ch => `${ch.field} ${JSON.stringify(ch.from)} → ${JSON.stringify(ch.to)}`).join('；')).join('\n')
      : '物候带无变化（替换未影响结算）。';
    $('provenanceBox').textContent =
      `修订：源件 ${revision.pieceId} 的事件 ${revision.eventId}，${JSON.stringify(revision.from)} → ${JSON.stringify(revision.to)}\n` +
      `引用链：\n${traceText}\n受影响物候带字段：${trace.affectedBandFields.join('、')}\n${bandText}`;

    fillPieces();
    drawClusters(null);
    renderLedger(null);
    buildSeries();
    $('sessionSummary').textContent = `已替换源件并重新生成（${nextPack.name}）。点击「运行一局」查看新局面。`;
  }

  function restore() {
    ui.workingPack = null;
    fillPieces();
    ui.lastSession = null;
    $('replayBtn').disabled = true;
    $('provenanceBox').textContent =
      '已回到初始样例：未修订源件重新生成的关卡与原始作品完全一致（见测试「可还原初始样例」）。';
    drawClusters(null);
    renderLedger(null);
    buildSeries();
    $('sessionSummary').textContent = pack().description;
  }

  // ---------- 启动 ----------

  function init() {
    initSelectors();
    fillPieces();
    $('pieceSelect').addEventListener('change', fillPieceEvents);
    $('pieceEventSelect').addEventListener('change', () => {
      const piece = currentPack().pieces.find(p => p.id === $('pieceSelect').value);
      const ev = piece.climate.events.find(e => e.id === $('pieceEventSelect').value);
      if (ev) $('pieceEventStart').value = ev.start;
    });
    $('runSessionBtn').addEventListener('click', runOne);
    $('replayBtn').addEventListener('click', replay);
    $('dayFirstBtn').addEventListener('click', () => { ui.dayIndex = 0; drawDaily(); });
    $('dayPrevBtn').addEventListener('click', () => { ui.dayIndex = Math.max(0, ui.dayIndex - 1); drawDaily(); });
    $('dayNextBtn').addEventListener('click', () => { ui.dayIndex = Math.min(E.DAY_COUNT - 1, ui.dayIndex + 1); drawDaily(); });
    $('replacePieceBtn').addEventListener('click', replaceOne);
    $('restorePieceBtn').addEventListener('click', restore);

    $('sessionSummary').textContent = pack().description;
    buildSeries();
    drawClusters(null);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
