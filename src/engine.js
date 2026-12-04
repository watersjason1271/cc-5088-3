/*
 * 物候日历核心引擎。
 * 开花由「休眠解除（需冷量）」与「当季积温（GDD）」共同决定；
 * 晚霜落在花期内使当季花序失效；授粉按 有效花期 ∩ 访花者到场区间 结算；
 * 实际结种量与模型期望偏离时，给出「回算前季积温」诊断。
 * UMD：浏览器挂到 window.PhenoEngine，Node 用 require 取得。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PhenoEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DAY_COUNT = 365;

  const DEFAULTS = {
    baseTemp: 5,          // 积温基温 ℃
    chillRequirement: 40, // 需冷量（单位）
    gddRequirement: 220,  // 解除休眠后所需积温
    flowerDuration: 12,   // 花期长度（天）
    frostThreshold: -2,   // 花序受害的日最低温阈值 ℃
    diurnalRange: 8,      // 日较差（由日均温推算日最低温）
    seedsPerFruit: 10,
    prevGDDPerInflorescence: 40, // 前季积温 -> 候选花序换算系数
    maxInflorescences: 60,
    recalcTolerance: 0.25 // 实际结种偏离期望超过该比例则建议回算前季积温
  };

  // 需冷量季节：11 月初至次年 3 月末（跨年两段，按年内日序表示）
  const CHILL_SEASON = [[305, 365], [1, 90]];

  function inChillSeason(day) {
    return CHILL_SEASON.some(([a, b]) => day >= a && day <= b);
  }

  // 简化 Utah 需冷量：暖冬高温会抵消已积累的单位
  function chillUnitsFor(meanTemp) {
    const t = meanTemp;
    if (t < 1.4) return 0;
    if (t <= 2.4) return 0.5;
    if (t <= 9.1) return 1;
    if (t <= 12.4) return 0.5;
    if (t <= 15.9) return 0;
    if (t <= 18) return -0.5;
    return -1;
  }

  function clampDay(d) { return Math.max(1, Math.min(DAY_COUNT, Math.round(d))); }

  /*
   * 由气候配置生成全年逐日温度。
   * climate: {
   *   meanAnnual, amplitude, peakDay, diurnalRange,
   *   events: [{ id, type: 'coldSnap'|'warmSpell'|'warmWinter', start, length, delta }],
   *   gddLock: { base, total, window: {start, length} }  // 可选：调整窗口内温度使全年总积温精确等于 total
   * }
   * 返回 [{ day, mean, min }]
   */
  function buildDailyTemps(climate) {
    const diurnal = climate.diurnalRange != null ? climate.diurnalRange : DEFAULTS.diurnalRange;
    const temps = [];
    for (let d = 1; d <= DAY_COUNT; d++) {
      const mean = climate.meanAnnual +
        climate.amplitude * Math.sin((2 * Math.PI * (d - climate.peakDay + DAY_COUNT)) / DAY_COUNT);
      temps.push({ day: d, mean, min: mean - diurnal / 2 });
    }
    for (const ev of climate.events || []) {
      const start = clampDay(ev.start);
      const end = Math.min(DAY_COUNT, start + ev.length - 1);
      for (let d = start; d <= end; d++) {
        // nightOnly：辐射霜夜只压低夜间最低温，不影响日均温积温
        if (!ev.nightOnly) temps[d - 1].mean += ev.delta;
        temps[d - 1].min += ev.delta;
      }
    }
    if (climate.gddLock) {
      const { base, total, window } = climate.gddLock;
      const s = clampDay(window.start);
      const e = Math.min(DAY_COUNT, s + window.length - 1);
      let rest = 0;
      for (let d = 1; d <= DAY_COUNT; d++) {
        if (d < s || d > e) rest += Math.max(0, temps[d - 1].mean - base);
      }
      const perDay = (total - rest) / (e - s + 1);
      for (let d = s; d <= e; d++) {
        temps[d - 1].mean = base + perDay;
        temps[d - 1].min = temps[d - 1].mean - diurnal / 2;
      }
    }
    return temps;
  }

  function gddTotal(temps, base) {
    let s = 0;
    for (const t of temps) s += Math.max(0, t.mean - base);
    return s;
  }

  // 需冷量累积；返回解除休眠日（未解除为 null）
  function accumulateChill(temps, requirement) {
    let cum = 0;
    let releaseDay = null;
    const cumByDay = new Array(DAY_COUNT).fill(0);
    // 按时间顺序：先上年末段(305..365)，再当年初段(1..90)
    const order = [];
    for (let d = 305; d <= DAY_COUNT; d++) order.push(d);
    for (let d = 1; d <= 90; d++) order.push(d);
    for (const d of order) {
      cum = Math.max(0, cum + chillUnitsFor(temps[d - 1].mean));
      cumByDay[d - 1] = cum;
      if (releaseDay === null && cum >= requirement) releaseDay = d;
    }
    return { releaseDay, totalUnits: cum, cumByDay };
  }

  // 自 fromDay 起累积 GDD，达到 requirement 的首日即开花始日；
  // 休眠在上一年末解除时跨年继续累积（搜索到第 250 日为止，避开秋季假开花）
  function findBloomStart(temps, base, requirement, fromDay) {
    let cum = 0;
    const seq = [];
    for (let d = fromDay; d <= DAY_COUNT; d++) seq.push(d);
    if (fromDay > 250) for (let d = 1; d <= 250; d++) seq.push(d);
    for (const d of seq) {
      cum += Math.max(0, temps[d - 1].mean - base);
      if (cum >= requirement) return { day: d, accumulated: cum };
    }
    return { day: null, accumulated: cum };
  }

  function frostDayList(temps, threshold) {
    const days = [];
    for (const t of temps) if (t.min < threshold) days.push(t.day);
    return days;
  }

  // 连续霜日合并为结霜窗口
  function frostWindows(days) {
    const wins = [];
    for (const d of days) {
      const last = wins[wins.length - 1];
      if (last && d === last.end + 1) last.end = d;
      else wins.push({ start: d, end: d });
    }
    return wins;
  }

  function dayRange(a, b) {
    const out = [];
    for (let d = a; d <= b; d++) out.push(d);
    return out;
  }

  function candidateCount(prevSeasonGDD, cfg) {
    const per = cfg.prevGDDPerInflorescence || DEFAULTS.prevGDDPerInflorescence;
    const cap = cfg.maxInflorescences || DEFAULTS.maxInflorescences;
    return Math.max(0, Math.min(cap, Math.round(prevSeasonGDD / per)));
  }

  /*
   * 结算一个地块一个生长季。
   * plot: {
   *   id, name, baseTemp, chillRequirement, gddRequirement, flowerDuration, frostThreshold,
   *   pollinator: { arrivalDay, duration },          // 访花者到场区间：由光周期决定，不随寒潮移动
   *   prevSeasonGDD,                                  // 前季积温真值 -> 实际候选花序
   *   prevSeasonGDDEstimate                           // 日历使用的估计值（可缺省=真值）
   * }
   * options.mode: 'A' 达到积温时登记候选花序 | 'B' 结算霜冻后再确定有效花期
   */
  function computeSeason(plot, climate, options) {
    const mode = (options && options.mode) || 'A';
    const cfg = Object.assign({}, DEFAULTS, {
      baseTemp: plot.baseTemp,
      chillRequirement: plot.chillRequirement,
      gddRequirement: plot.gddRequirement,
      flowerDuration: plot.flowerDuration,
      frostThreshold: plot.frostThreshold
    });
    const temps = buildDailyTemps(climate);
    const diagnostics = [];

    const chill = accumulateChill(temps, cfg.chillRequirement);
    const frosts = frostDayList(temps, cfg.frostThreshold);
    const frostWins = frostWindows(frosts);
    const lastFrostDay = frosts.length ? frosts[frosts.length - 1] : null;

    const band = {
      plotId: plot.id,
      plotName: plot.name,
      mode,
      chillRequired: cfg.chillRequirement,
      chillUnits: chill.totalUnits,
      dormancyReleaseDay: chill.releaseDay,
      gddRequired: cfg.gddRequirement,
      totalSeasonGDD: gddTotal(temps, cfg.baseTemp),
      frostDays: frosts,
      frostWindows: frostWins,
      lastFrostDay,
      pollinatorWindow: { start: plot.pollinator.arrivalDay, end: plot.pollinator.arrivalDay + plot.pollinator.duration - 1 },
      bloomStart: null,
      bloomWindow: null,
      registeredAtDay: null,
      registeredCandidates: 0,
      frostInvalidatedDays: [],
      effectiveBloomDays: [],
      overlapDays: [],
      fruitSet: 0,
      seedSet: 0,
      expectedSeedSet: 0,
      diagnostics,
      basis: null,
      temps
    };

    if (chill.releaseDay === null) {
      diagnostics.push({ code: 'DORMANCY_NOT_RELEASED', message: '需冷量不足，休眠未解除，当季无花期' });
      band.basis = basisText(mode, null);
      return band;
    }

    const bloom = findBloomStart(temps, cfg.baseTemp, cfg.gddRequirement, chill.releaseDay);
    band.gddAtBloom = bloom.accumulated;
    if (bloom.day === null) {
      diagnostics.push({ code: 'GDD_NOT_MET', message: '当季积温未达到开花需求' });
      band.basis = basisText(mode, null);
      return band;
    }

    const bloomStart = bloom.day;
    const bloomEnd = Math.min(DAY_COUNT, bloomStart + cfg.flowerDuration - 1);
    const windowDays = dayRange(bloomStart, bloomEnd);
    const frostSet = new Set(frosts);
    const invalidated = windowDays.filter(d => frostSet.has(d));
    const effective = windowDays.filter(d => !frostSet.has(d));
    const pol = band.pollinatorWindow;
    const overlap = effective.filter(d => d >= pol.start && d <= pol.end);

    const actualN = candidateCount(plot.prevSeasonGDD, cfg);
    const estN = candidateCount(
      plot.prevSeasonGDDEstimate != null ? plot.prevSeasonGDDEstimate : plot.prevSeasonGDD, cfg);

    const fruits = actualN * overlap.length / cfg.flowerDuration;
    const seeds = Math.round(fruits * cfg.seedsPerFruit);
    const expectedSeeds = Math.round(estN * overlap.length / cfg.flowerDuration * cfg.seedsPerFruit);

    band.bloomStart = bloomStart;
    band.bloomWindow = { start: bloomStart, end: bloomEnd };
    band.frostInvalidatedDays = invalidated;
    band.effectiveBloomDays = effective;
    band.overlapDays = overlap;
    band.fruitSet = Math.round(fruits * 10) / 10;
    band.seedSet = seeds;
    band.expectedSeedSet = expectedSeeds;

    if (invalidated.length > 0) {
      diagnostics.push({
        code: 'INFLORESCENCE_DAMAGED',
        message: `晚霜落在花期内，${invalidated.length} 天花序失效（与休眠解除无关）`,
        days: invalidated
      });
    }

    // 用实际结种量判断何时应回算前季积温：
    // 模型已计入当季霜冻与访花空缺，若实际结种仍显著偏离期望，误差只能来自前季积温估计。
    const tol = cfg.recalcTolerance;
    if (expectedSeeds > 0) {
      const ratio = seeds / expectedSeeds;
      if (ratio < 1 - tol || ratio > 1 + tol) {
        diagnostics.push({
          code: 'RECALC_PREV_SEASON_GDD',
          message: `实际结种 ${seeds} 与模型期望 ${expectedSeeds} 偏离超过 ${Math.round(tol * 100)}%，当季霜冻与访花空缺已计入，应回算前季积温`,
          actualSeeds: seeds,
          expectedSeeds,
          suggestedPrevSeasonGDD: Math.round(
            (plot.prevSeasonGDDEstimate != null ? plot.prevSeasonGDDEstimate : plot.prevSeasonGDD) * ratio)
        });
      }
    }

    if (mode === 'A') {
      // 达到积温当日登记候选花序并发布花期；晚霜日后追加失效标注
      band.registeredAtDay = bloomStart;
      band.registeredCandidates = estN;
      band.publishedWindow = { start: bloomStart, end: bloomEnd };
    } else {
      // 结算霜冻后（花期内最后霜日之后）再确定有效花期
      const settleDay = Math.max(
        bloomStart,
        ...frostWins.filter(w => w.start <= bloomEnd).map(w => w.end + 1),
        bloomStart
      );
      band.registeredAtDay = Math.min(settleDay, bloomEnd);
      band.registeredCandidates = estN;
      band.publishedWindow = effective.length
        ? { start: effective[0], end: effective[effective.length - 1] }
        : null;
    }
    band.basis = basisText(mode, band);
    return band;
  }

  function basisText(mode, band) {
    if (mode === 'A') {
      return band && band.registeredAtDay != null
        ? `依据：办法A · 第${band.registeredAtDay}日达到积温时登记候选花序，晚霜日后追加花序失效标注`
        : '依据：办法A · 达到积温时登记候选花序（本季未达开花条件）';
    }
    return band && band.lastFrostDay != null
      ? `依据：办法B · 霜冻结算（最后霜日第${band.lastFrostDay}日）后确定有效花期`
      : '依据：办法B · 结算霜冻后确定有效花期（本季无霜日）';
  }

  // 合并关卡年份配置与界面拖动覆盖，得到某地块当年气候
  function resolveClimate(plot, yearConfig, overrides) {
    const byId = {};
    for (const ev of plot.climate.events || []) byId[ev.id] = Object.assign({}, ev);
    const yc = (yearConfig && yearConfig.plotEvents && yearConfig.plotEvents[plot.id]) || {};
    for (const id of Object.keys(yc)) {
      if (byId[id]) Object.assign(byId[id], yc[id]);
    }
    const ov = (overrides && overrides[plot.id]) || {};
    for (const id of Object.keys(ov)) {
      if (byId[id]) Object.assign(byId[id], ov[id]);
    }
    const climate = Object.assign({}, plot.climate, { events: Object.values(byId) });
    const add = (yearConfig && yearConfig.addEvents && yearConfig.addEvents[plot.id]) || [];
    climate.events = climate.events.concat(add.map(e => Object.assign({}, e)));
    return climate;
  }

  // 结算某关卡某一年全部地块
  function computeYear(level, yearIndex, options) {
    const opts = options || {};
    const mode = opts.mode || 'A';
    const yearConfig = level.years[yearIndex % level.years.length];
    const bands = level.plots.map(plot =>
      computeSeason(plot, resolveClimate(plot, yearConfig, opts.overrides), { mode }));
    return {
      levelId: level.id,
      levelName: level.name,
      yearIndex,
      yearName: yearConfig.name,
      mode,
      bands
    };
  }

  return {
    DAY_COUNT,
    DEFAULTS,
    CHILL_SEASON,
    inChillSeason,
    chillUnitsFor,
    buildDailyTemps,
    gddTotal,
    accumulateChill,
    findBloomStart,
    frostDayList,
    frostWindows,
    candidateCount,
    computeSeason,
    resolveClimate,
    computeYear
  };
});
