/*
 * 逐日观察：把一个已结算物候带展开成 365 个日快照，
 * 供生态关卡视图按天推进，观察错开花期的一年（霜日、花期、访花窗口、积温累积）。
 * UMD：浏览器 window.PhenoDaily，Node require。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.PhenoDaily = factory(root.PhenoEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  // 自建关卡/素材关卡中取某地块某年的气候与物候带
  function daySeries(level, yearIndex, plotId) {
    const idx = yearIndex || 0;
    const year = E.computeYear(level, idx, { mode: 'A' });
    const band = year.bands.find(b => b.plotId === plotId);
    if (!band) throw new Error(`地块 ${plotId} 不在关卡 ${level.id} 中`);
    const plot = level.plots.find(p => p.id === plotId);
    const climate = E.resolveClimate(plot, level.years[idx % level.years.length], null);
    const temps = E.buildDailyTemps(climate);

    const frostSet = new Set(band.frostDays);
    const bloom = band.bloomWindow;
    const invalidSet = new Set(band.frostInvalidatedDays);
    const overlapSet = new Set(band.overlapDays);
    const pol = band.pollinatorWindow;

    let gddCum = 0;
    const days = temps.map(t => {
      gddCum += Math.max(0, t.mean - (plot.baseTemp || E.DEFAULTS.baseTemp));
      const d = t.day;
      return {
        day: d,
        meanTemp: Math.round(t.mean * 10) / 10,
        minTemp: Math.round(t.min * 10) / 10,
        gddCum: Math.round(gddCum * 10) / 10,
        frost: frostSet.has(d),
        inBloom: !!bloom && d >= bloom.start && d <= bloom.end,
        bloomStart: bloom ? bloom.start === d : false,
        inflorescenceDamaged: invalidSet.has(d),
        pollinatorPresent: d >= pol.start && d <= pol.end,
        pollinationOverlap: overlapSet.has(d),
        dormancyRelease: band.dormancyReleaseDay === d
      };
    });

    return {
      levelId: level.id,
      yearName: year.yearName,
      plotId,
      plotName: plot.name,
      band,
      days,
      milestones: {
        dormancyReleaseDay: band.dormancyReleaseDay,
        bloomStart: bloom ? bloom.start : null,
        bloomEnd: bloom ? bloom.end : null,
        firstFrost: band.frostDays.length ? band.frostDays[0] : null,
        lastFrost: band.lastFrostDay,
        pollinatorStart: pol.start,
        pollinatorEnd: pol.end
      }
    };
  }

  // 错峰指标：花期与访花窗口的错位天数，用于复盘开花错位
  function mismatchSummary(series) {
    const m = series.milestones;
    if (m.bloomStart == null) {
      return { bloomDays: 0, overlapDays: 0, mismatchDays: null, note: '本季未开花' };
    }
    const bloomDays = m.bloomEnd - m.bloomStart + 1;
    const overlap = series.band.overlapDays.length;
    return {
      bloomDays,
      overlapDays: overlap,
      mismatchDays: bloomDays - overlap,
      note: overlap === 0 ? '花期与访花窗口完全错位' : `花期内 ${bloomDays - overlap} 天无访花者或受霜害`
    };
  }

  return { daySeries, mismatchSummary };
});
