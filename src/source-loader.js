/*
 * 制作源稿载入逻辑。
 * 把素材包（assets/phenology-packs）的源件按引用拼合成引擎可结算的关卡，
 * 并保留 provenance：最终作品的每个物候带都能回溯到具体 piece 与事件源件。
 * 支持替换其中一项源件后重新生成，并沿引用链说明改动如何传到年度物候带。
 * UMD：浏览器 window.PhenoSources，Node require。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.PhenoSources = factory(root.PhenoEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function plotFields(piece) {
    const { id, name } = piece;
    return Object.assign({ id, name }, piece.plot);
  }

  /*
   * 素材包 → 引擎关卡。
   * 每个 session 成为一个年份；climateByPlot 中的事件覆盖沿 piece→plot→year 引用注入。
   */
  function buildLevelFromPack(pack, revisions) {
    const revs = revisions || pack._revisions || [];
    const plots = pack.pieces.map(piece => {
      const plot = plotFields(piece);
      plot.climate = clone(piece.climate);
      plot._provenance = {
        packId: pack.id,
        pieceId: piece.id,
        kind: piece.kind,
        eventRefs: (piece.climate.events || []).map(ev => ev.id),
        revisions: revs.filter(r => r.pieceId === piece.id)
      };
      return plot;
    });
    const years = pack.sessions.map(s => ({
      name: s.name,
      plotEvents: clone(s.climateByPlot || {}),
      addEvents: clone(s.addEvents || {})
    }));
    return {
      id: pack.id,
      name: pack.name,
      description: pack.description || '',
      plots,
      years,
      provenance: {
        packId: pack.id,
        source: 'phenology-packs',
        revisions: clone(revs),
        pieces: pack.pieces.map(p => ({ pieceId: p.id, kind: p.kind, eventRefs: (p.climate.events || []).map(ev => ev.id) }))
      }
    };
  }

  // 取某 session 下某源件的实际气候（含 session 覆盖与界面拖动 overrides）
  function resolvePackClimate(pack, sessionId, pieceId, overrides) {
    const level = buildLevelFromPack(pack);
    const plot = level.plots.find(p => p.id === pieceId);
    const session = pack.sessions.find(s => s.id === sessionId) || {};
    const yearConfig = {
      plotEvents: clone(session.climateByPlot || {}),
      addEvents: clone(session.addEvents || {})
    };
    return E.resolveClimate(plot, yearConfig, overrides);
  }

  // 替换源件中的一项输入（事件参数），返回新素材包与修订记录
  function replaceEvent(pack, pieceId, eventId, eventPatch) {
    const piece = pack.pieces.find(p => p.id === pieceId);
    if (!piece) throw new Error(`未知源件 ${pieceId}`);
    const ev = (piece.climate.events || []).find(e => e.id === eventId);
    if (!ev) throw new Error(`源件 ${pieceId} 中未知事件 ${eventId}`);
    const before = {};
    for (const k of Object.keys(eventPatch)) before[k] = ev[k];
    const nextPack = clone(pack);
    const nextPiece = nextPack.pieces.find(p => p.id === pieceId);
    const nextEv = nextPiece.climate.events.find(e => e.id === eventId);
    Object.assign(nextEv, eventPatch);
    const revision = { pieceId, eventId, path: `climate.events.${eventId}`, from: before, to: clone(eventPatch) };
    nextPack._revisions = (pack._revisions || []).concat(revision);
    return { pack: nextPack, revision };
  }

  // 替换源件中的地块参数（如 gddRequirement / pollinator 到场日）
  function replacePlotField(pack, pieceId, field, value) {
    const piece = pack.pieces.find(p => p.id === pieceId);
    if (!piece) throw new Error(`未知源件 ${pieceId}`);
    const nextPack = clone(pack);
    const nextPiece = nextPack.pieces.find(p => p.id === pieceId);
    const revision = { pieceId, path: `plot.${field}`, from: piece.plot[field], to: value };
    nextPiece.plot[field] = value;
    nextPack._revisions = (pack._revisions || []).concat(revision);
    return { pack: nextPack, revision };
  }

  function revisionsOf(packOrLevel) {
    if (packOrLevel._revisions) return packOrLevel._revisions;
    return (packOrLevel.provenance && packOrLevel.provenance.revisions) || [];
  }

  /*
   * 引用链：源件事件 → 地块气候 → 年度物候带输出。
   * 用于回答「改动沿哪条引用传到了最终作品」。
   */
  function traceEvent(level, plotId, eventId) {
    const plot = level.plots.find(p => p.id === plotId);
    if (!plot) throw new Error(`关卡 ${level.id} 中未知地块 ${plotId}`);
    const prov = plot._provenance || {};
    if (prov.eventRefs && !prov.eventRefs.includes(eventId)) {
      throw new Error(`事件 ${eventId} 不属于源件 ${prov.pieceId || plotId}`);
    }
    const ev = (plot.climate.events || []).find(e => e.id === eventId);
    return {
      chain: [
        { step: 1, from: `source piece ${prov.pieceId || plotId}`, ref: eventId, value: ev ? clone(ev) : null },
        { step: 2, from: 'piece.climate.events', to: `level.plot.${plotId}.climate.events` },
        { step: 3, from: `plot.${plotId}.climate`, to: 'engine.computeSeason → 年度物候带' }
      ],
      affectedBandFields: ev && ev.type === 'frostNight'
        ? ['frostDays', 'frostWindows', 'frostInvalidatedDays', 'effectiveBloomDays', 'overlapDays', 'fruitSet', 'seedSet']
        : ['temps', 'totalSeasonGDD', 'dormancyReleaseDay', 'bloomWindow', 'overlapDays', 'fruitSet', 'seedSet']
    };
  }

  // 对比修订前后两个已生成关卡的同年结算，列出沿引用链变化的物候带字段
  function diffBands(baseLevel, changedLevel, yearIndex) {
    const idx = yearIndex || 0;
    const base = E.computeYear(baseLevel, idx, { mode: 'A' });
    const changed = E.computeYear(changedLevel, idx, { mode: 'A' });
    const watch = ['dormancyReleaseDay', 'bloomStart', 'frostDays', 'frostInvalidatedDays',
      'effectiveBloomDays', 'overlapDays', 'fruitSet', 'seedSet', 'totalSeasonGDD'];
    const out = [];
    for (let i = 0; i < base.bands.length; i++) {
      const a = base.bands[i], b = changed.bands[i];
      const changes = [];
      for (const k of watch) {
        const av = JSON.stringify(a[k]);
        const bv = JSON.stringify(b[k]);
        if (av !== bv) changes.push({ field: k, from: a[k], to: b[k] });
      }
      if (changes.length) out.push({ plotId: a.plotId, plotName: a.plotName, changes });
    }
    return { revisions: revisionsOf(changedLevel), changedBands: out };
  }

  // 把引擎内置关卡包装成同源稿结构（用于暖冬接早春寒潮边界样例的替换与还原）。
  // 年份 addEvents 也是该局面的一项输入：并入对应源件的 climate.events，并登记来源。
  function fromEngineLevel(level) {
    const addedByPlot = {};
    for (const y of level.years) {
      for (const [pid, evs] of Object.entries(y.addEvents || {})) {
        (addedByPlot[pid] = addedByPlot[pid] || []).push(...clone(evs));
      }
    }
    return {
      id: `derived-${level.id}`,
      name: level.name,
      description: level.description || '',
      pieces: level.plots.map(p => {
        const c = Object.assign({}, p);
        delete c.climate;
        return {
          id: p.id,
          kind: 'derived',
          name: p.name,
          plot: c,
          climate: Object.assign({}, clone(p.climate), {
            events: (clone(p.climate.events || [])).concat(addedByPlot[p.id] || [])
          })
        };
      }),
      sessions: level.years.map((y, i) => ({
        id: `y${i}`,
        name: y.name,
        climateByPlot: clone(y.plotEvents || {}),
        addEvents: {}
      }))
    };
  }

  return {
    buildLevelFromPack,
    resolvePackClimate,
    replaceEvent,
    replacePlotField,
    revisionsOf,
    traceEvent,
    diffBands,
    fromEngineLevel
  };
});
