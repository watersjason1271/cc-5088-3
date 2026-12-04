/*
 * 霜冻预报与花簇迁移模块。
 * 在引擎「地块-季度」结算之外，提供逐花簇的跨季成活账：
 *  - 候选花序按前季积温成簇，均摊到开花窗口；
 *  - 霜冻预报在威胁霜窗开始前 lead 天发布，玩家选择留在原栖地或迁移「尚未开放」的花簇；
 *  - 已经开放的花簇不可迁移；霜日落在某簇开放后的花期内即冻伤；
 *  - 回拨天气重放时，预报当日已开放的花簇锁定原结局，不能再次获得收益。
 * UMD：浏览器 window.PhenoRelocation，Node require。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.PhenoRelocation = factory(root.PhenoEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  const DEFAULT_LEAD = 7;
  const DEFAULT_CAPACITY = 40;

  function candidateN(plot) {
    return E.candidateCount(plot.prevSeasonGDD, Object.assign({}, E.DEFAULTS, plot));
  }

  // 候选花序均摊到花期：第 i 簇占据 slot 槽位
  function buildClusters(plot, band) {
    const n = candidateN(plot);
    const clusters = [];
    if (!band.bloomWindow) return clusters;
    const start = band.bloomWindow.start;
    const len = plot.flowerDuration || E.DEFAULTS.flowerDuration;
    for (let i = 0; i < n; i++) {
      clusters.push({
        id: `${plot.id}-c${i + 1}`,
        homePlotId: plot.id,
        locationPlotId: plot.id,
        openDay: start + Math.floor(i * len / n),
        status: 'unopened', // unopened | open | migrated | damaged | fruited
        openAtForecast: false,
        damaged: false,
        fruited: false,
        seeds: 0,
        locked: false
      });
    }
    return clusters;
  }

  // 威胁霜窗：只识别霜夜事件（nightOnly）造成的窗口，且起始日落在开花前 30 天到花期末尾。
  // 寒潮（coldSnap）带来的低温不构成霜冻预报对象。
  function threateningFrost(band, lead, climate) {
    if (!band.bloomWindow) return null;
    const s = band.bloomWindow.start;
    const e = band.bloomWindow.end;
    const frostEvents = ((climate && climate.events) || []).filter(ev => ev.nightOnly);
    const candidates = band.frostWindows.filter(w => w.start >= s - 30 && w.start <= e)
      .map(w => {
        const src = frostEvents.find(ev => w.start >= ev.start && w.start <= ev.start + ev.length - 1);
        return src ? Object.assign({ sourceEventId: src.id }, w) : null;
      })
      .filter(Boolean);
    return candidates.length ? candidates[0] : null;
  }

  function clusterSpan(cluster, plot) {
    const dur = plot.flowerDuration || E.DEFAULTS.flowerDuration;
    const days = [];
    for (let d = cluster.openDay; d < cluster.openDay + dur && d <= E.DAY_COUNT; d++) days.push(d);
    return days;
  }

  function frostDamaged(cluster, plot, band) {
    const frostSet = new Set(band.frostDays);
    return clusterSpan(cluster, plot).some(d => frostSet.has(d));
  }

  function pollinated(cluster, plot) {
    const p = plot.pollinator;
    const end = p.arrivalDay + p.duration - 1;
    return cluster.openDay >= p.arrivalDay && cluster.openDay <= end;
  }

  function emptyPlotLedger(plot) {
    return {
      plotId: plot.id, plotName: plot.name,
      total: 0, openAtForecast: 0, unopened: 0, movedAway: 0, received: 0,
      damaged: 0, fruited: 0, surviving: 0, seeds: 0
    };
  }

  /*
   * 运行一局霜冻迁移。
   * input: {
   *   homePlot, homeClimate, refugePlot, refugeClimate,
   *   action: 'stay' | 'move', moveCount?: number,
   *   forecastLead?: number, mode?: 'A'|'B'
   * }
   */
  function runRelocation(input) {
    const lead = input.forecastLead != null ? input.forecastLead : DEFAULT_LEAD;
    const mode = input.mode || 'A';
    const home = input.homePlot;
    const refuge = input.refugePlot;
    const plotsById = { [home.id]: home, [refuge.id]: refuge };

    const homeBand = E.computeSeason(home, input.homeClimate, { mode });
    const refugeBand = E.computeSeason(refuge, input.refugeClimate, { mode });
    const bandsById = { [home.id]: homeBand, [refuge.id]: refugeBand };

    const clusters = buildClusters(home, homeBand);
    const frost = threateningFrost(homeBand, lead, input.homeClimate);
    const forecastDay = frost ? frost.start - lead : null;

    for (const c of clusters) {
      c.openAtForecast = forecastDay != null && c.openDay <= forecastDay;
      c.status = c.openAtForecast ? 'open' : 'unopened';
      if (c.openAtForecast) c.locked = true; // 已开放批次：后续重放锁定
    }

    const capacity = refuge.capacity != null ? refuge.capacity : DEFAULT_CAPACITY;
    const eligible = clusters.filter(c => !c.openAtForecast);
    const quota = {
      total: Math.min(eligible.length, capacity),
      eligibleUnopened: eligible.length,
      openExcluded: clusters.length - eligible.length,
      destinationCap: capacity
    };

    let movers = [];
    if (input.action === 'move' && quota.total > 0 && refugeBand.bloomWindow) {
      const want = Math.min(input.moveCount != null ? input.moveCount : quota.total, quota.total);
      movers = eligible.slice(0, want);
      const rStart = refugeBand.bloomWindow.start;
      const rLen = refuge.flowerDuration || E.DEFAULTS.flowerDuration;
      movers.forEach((c, i) => {
        c.status = 'migrated';
        c.locationPlotId = refuge.id;
        c.openDay = rStart + Math.floor(i * rLen / Math.max(movers.length, 1));
      });
    }

    // 霜冻结算 + 授粉结算（迁移簇按目的地气候与访花窗口）
    for (const c of clusters) {
      const plot = plotsById[c.locationPlotId];
      const band = bandsById[c.locationPlotId];
      if (frostDamaged(c, plot, band)) {
        c.damaged = true;
        c.status = 'damaged';
        continue;
      }
      if (pollinated(c, plot)) {
        c.fruited = true;
        c.status = 'fruited';
        c.seeds = E.DEFAULTS.seedsPerFruit;
      }
    }

    const ledger = { [home.id]: emptyPlotLedger(home), [refuge.id]: emptyPlotLedger(refuge) };
    for (const c of clusters) {
      const row = ledger[c.locationPlotId];
      row.total++;
      if (c.locationPlotId === refuge.id) row.received++;
      if (c.damaged) row.damaged++;
      if (c.fruited) { row.fruited++; row.seeds += c.seeds; }
      if (!c.damaged) row.surviving++;
    }
    const homeRow = ledger[home.id];
    homeRow.openAtForecast = quota.openExcluded;
    homeRow.unopened = quota.eligibleUnopened;
    homeRow.movedAway = movers.length;

    const nextSeasonPlots = [
      {
        plotId: home.id, plotName: home.name,
        available: ledger[home.id].surviving > 0,
        reason: ledger[home.id].surviving > 0
          ? `原栖地存活 ${ledger[home.id].surviving} 簇，下季地块保留`
          : '原栖地无存活花簇，下季地块不可用'
      },
      {
        plotId: refuge.id, plotName: refuge.name,
        available: ledger[refuge.id].surviving > 0,
        reason: ledger[refuge.id].surviving > 0
          ? `庇护地存活 ${ledger[refuge.id].surviving} 簇，下季地块启用`
          : '无迁入存活花簇，庇护地下季不启用'
      }
    ];

    return {
      action: input.action,
      forecast: frost ? { window: frost, forecastDay, lead } : null,
      quota,
      moved: movers.map(c => c.id),
      clusters,
      ledger: Object.values(ledger),
      nextSeasonPlots,
      bands: bandsById,
      totalSeeds: clusters.reduce((s, c) => s + c.seeds, 0)
    };
  }

  /*
   * 回拨天气重放一局：重新计算气候，但预报当日已开放（locked）的花簇
   * 保留原局结局，不能因新天气再次获得收益；其余花簇按新气候重算。
   * 迁移名单以原局记录为准，避免新气候下分组变化造成名单错位。
   */
  function replaySession(session, newInput) {
    const merged = Object.assign({}, newInput, {
      action: 'stay', // 先按不迁移重算气候，再按原局记录手工恢复迁移
      forecastLead: session.forecast ? session.forecast.lead : DEFAULT_LEAD
    });
    const fresh = runRelocation(merged);
    const priorById = {};
    for (const c of session.clusters) priorById[c.id] = c;

    // 原局庇护地花期，用于给重放迁移簇重新分配开放日
    const homeId = fresh.clusters.length ? fresh.clusters[0].homePlotId : null;
    const refugeId = fresh.clusters.find(c => c.homePlotId !== c.locationPlotId)
      ? session.clusters.find(c => c.homePlotId !== c.locationPlotId).locationPlotId
      : null;
    const refugeBand = refugeId ? fresh.bands[refugeId] : null;

    const priorMoved = session.clusters.filter(c => c.homePlotId !== c.locationPlotId);
    priorMoved.forEach((old, i) => {
      const c = fresh.clusters.find(x => x.id === old.id);
      if (!c || c.locked) return;
      c.locationPlotId = old.locationPlotId;
      if (refugeBand && refugeBand.bloomWindow) {
        const rLen = newInput.refugePlot.flowerDuration || E.DEFAULTS.flowerDuration;
        c.openDay = refugeBand.bloomWindow.start + Math.floor(i * rLen / Math.max(priorMoved.length, 1));
      }
    });

    for (const c of fresh.clusters) {
      const old = priorById[c.id];
      if (old && old.locked) {
        c.locked = true;
        c.openAtForecast = true;
        c.locationPlotId = old.locationPlotId;
        c.openDay = old.openDay;
        c.damaged = old.damaged;
        c.fruited = old.fruited;
        c.seeds = old.seeds;
        c.status = old.status;
        continue;
      }
      // 未锁定簇：按新气候与（可能恢复的）新位置重新结算
      const plot = c.locationPlotId === homeId ? newInput.homePlot : newInput.refugePlot;
      const band = c.locationPlotId === homeId ? fresh.bands[homeId] : fresh.bands[c.locationPlotId];
      c.damaged = frostDamaged(c, plot, band);
      c.fruited = false;
      c.seeds = 0;
      if (c.damaged) {
        c.status = 'damaged';
      } else if (pollinated(c, plot)) {
        c.fruited = true;
        c.status = 'fruited';
        c.seeds = E.DEFAULTS.seedsPerFruit;
      } else {
        c.status = 'unopened';
      }
    }

    // 重算账本与下季地块
    for (const row of fresh.ledger) {
      row.total = row.openAtForecast = row.unopened = row.movedAway = row.received = 0;
      row.damaged = row.fruited = row.surviving = row.seeds = 0;
    }
    const ledgerById = {};
    for (const row of fresh.ledger) ledgerById[row.plotId] = row;
    for (const c of fresh.clusters) {
      const row = ledgerById[c.locationPlotId];
      row.total++;
      if (c.locationPlotId !== c.homePlotId) row.received++;
      if (c.damaged) row.damaged++;
      if (c.fruited) { row.fruited++; row.seeds += c.seeds; }
      if (!c.damaged) row.surviving++;
      if (c.locationPlotId === c.homePlotId) {
        if (c.openAtForecast) row.openAtForecast++;
        else row.unopened++;
      }
    }
    if (homeId && ledgerById[homeId]) {
      ledgerById[homeId].movedAway = fresh.clusters.filter(c => c.locationPlotId !== homeId).length;
    }

    fresh.totalSeeds = fresh.clusters.reduce((s, c) => s + c.seeds, 0);
    fresh.action = session.action;
    fresh.moved = priorMoved.map(c => c.id);
    fresh.nextSeasonPlots = fresh.nextSeasonPlots.map(p => ({
      plotId: p.plotId, plotName: p.plotName,
      available: ledgerById[p.plotId].surviving > 0,
      reason: ledgerById[p.plotId].surviving > 0
        ? `重放后存活 ${ledgerById[p.plotId].surviving} 簇，下季地块保留`
        : '重放后无存活花簇，下季地块不可用'
    }));
    fresh.replayed = true;
    fresh.lockedIds = session.clusters.filter(c => c.locked).map(c => c.id);
    return fresh;
  }

  return {
    DEFAULT_LEAD,
    DEFAULT_CAPACITY,
    candidateN,
    buildClusters,
    threateningFrost,
    frostDamaged,
    pollinated,
    runRelocation,
    replaySession
  };
});
