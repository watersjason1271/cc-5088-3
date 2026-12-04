/*
 * 物候日历新素材登记。三份不同气候节奏的挑战包（制作源稿）+
 * 一份给地图作者的「同积温不同霜序」素材包。
 * 每个 piece 是可独立替换的源件；loader 按引用拼合成引擎可结算的关卡。
 * UMD：浏览器 window.PhenoAssets，Node require。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PhenoAssets = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const base = {
    baseTemp: 5, chillRequirement: 55, gddRequirement: 160, flowerDuration: 12,
    frostThreshold: -2, prevSeasonGDD: 1800
  };
  // 庇护地共用气候：无霜、暖段催花，访花窗口更长
  const refugeClimate = (spellId) => ({
    meanAnnual: 12, amplitude: 11, peakDay: 105, diurnalRange: 7,
    events: [
      { id: spellId, type: 'warmSpell', start: 58, length: 24, delta: 4, draggable: true, label: '庇护地暖段' }
    ]
  });
  const refugePlot = Object.assign({}, base, {
    chillRequirement: 50, pollinator: { arrivalDay: 105, duration: 40 }, capacity: 40
  });

  // 早春暖谷：回暖催花，霜在花前一局全簇未开；跨花期一局已有开放批次
  const earlyWarm = {
    id: 'pack-early-warm-valley',
    name: '早春暖谷 · 霜在花前',
    rhythm: 'early-warm',
    description: '早春回暖提前催花；霜冻出现在始花之前时全部花簇尚未开放，霜跨过开花时刻时已有一批开放且不可迁移。',
    pieces: [
      {
        id: 'ew-home', kind: 'home', name: '暖谷原栖地',
        plot: Object.assign({}, base, {
          pollinator: { arrivalDay: 100, duration: 30 }, capacity: 0
        }),
        climate: {
          meanAnnual: 11, amplitude: 12, peakDay: 105, diurnalRange: 8,
          events: [
            { id: 'ew-spell', type: 'warmSpell', start: 45, length: 35, delta: 6, draggable: true, label: '早春回暖' },
            { id: 'ew-frost', type: 'frostNight', start: 100, length: 4, delta: -14, nightOnly: true, draggable: true, label: '花前霜冻' }
          ]
        }
      },
      {
        id: 'ew-refuge', kind: 'refuge', name: '高海拔台地',
        plot: Object.assign({}, refugePlot),
        climate: refugeClimate('ew-r-spell')
      }
    ],
    sessions: [
      { id: 'ew-s1', name: '霜在花前', climateByPlot: { 'ew-home': { 'ew-frost': { start: 100, length: 4 } } } },
      { id: 'ew-s2', name: '霜跨花期', climateByPlot: { 'ew-home': { 'ew-frost': { start: 116, length: 7 } } } }
    ]
  };

  // 倒春寒走廊：寒潮拖慢积温使花期整体后移，霜冻仍跨过开花时刻
  const coldCorridor = {
    id: 'pack-cold-corridor',
    name: '倒春寒走廊 · 寒潮拖后花期',
    rhythm: 'cold-snap',
    description: '早春寒潮压低日均温、拖慢积温，花期整体后移；霜在花前一局名额充足，跨花期一局开放批次被锁在原栖地。',
    pieces: [
      {
        id: 'cc-home', kind: 'home', name: '走廊原栖地',
        plot: Object.assign({}, base, {
          pollinator: { arrivalDay: 100, duration: 30 }, capacity: 0
        }),
        climate: {
          meanAnnual: 11, amplitude: 12, peakDay: 105, diurnalRange: 8,
          events: [
            { id: 'cc-spell', type: 'warmSpell', start: 45, length: 35, delta: 6, draggable: true, label: '早春回暖' },
            { id: 'cc-snap', type: 'coldSnap', start: 85, length: 7, delta: -9, draggable: true, label: '走廊寒潮' },
            { id: 'cc-frost', type: 'frostNight', start: 108, length: 4, delta: -14, nightOnly: true, draggable: true, label: '霜冻' }
          ]
        }
      },
      {
        id: 'cc-refuge', kind: 'refuge', name: '背风坳',
        plot: Object.assign({}, refugePlot),
        climate: refugeClimate('cc-r-spell')
      }
    ],
    sessions: [
      { id: 'cc-s1', name: '霜在花前', climateByPlot: { 'cc-home': { 'cc-frost': { start: 108, length: 4 } } } },
      { id: 'cc-s2', name: '霜跨花期', climateByPlot: { 'cc-home': { 'cc-frost': { start: 118, length: 12 } } } }
    ]
  };

  // 暖冬台地：暖冬削弱需冷量、推迟休眠解除，再迎早春寒潮；霜序落在后移的花期上
  const warmWinter = {
    id: 'pack-warm-winter-bench',
    name: '暖冬台地 · 暖冬接寒潮',
    rhythm: 'warm-winter',
    description: '暖冬段削弱需冷量、推迟休眠解除，早春寒潮再拖慢积温；用于观察错开花期的一年，霜序与前两包错位。',
    pieces: [
      {
        id: 'ww-home', kind: 'home', name: '台地原栖地',
        plot: Object.assign({}, base, {
          chillRequirement: 130, pollinator: { arrivalDay: 100, duration: 30 }, capacity: 0
        }),
        climate: {
          meanAnnual: 11.5, amplitude: 11.5, peakDay: 105, diurnalRange: 8,
          events: [
            { id: 'ww-winter-1', type: 'warmWinter', start: 335, length: 31, delta: 7, label: '暖冬（年末段）' },
            { id: 'ww-winter-2', type: 'warmWinter', start: 1, length: 65, delta: 7, label: '暖冬（年初段）' },
            { id: 'ww-snap', type: 'coldSnap', start: 80, length: 8, delta: -9, draggable: true, label: '早春寒潮' },
            { id: 'ww-frost', type: 'frostNight', start: 92, length: 4, delta: -14, nightOnly: true, draggable: true, label: '霜冻' }
          ]
        }
      },
      {
        id: 'ww-refuge', kind: 'refuge', name: '冷凉北坡',
        plot: Object.assign({}, refugePlot),
        climate: refugeClimate('ww-r-spell')
      }
    ],
    sessions: [
      { id: 'ww-s1', name: '霜在花前', climateByPlot: { 'ww-home': { 'ww-frost': { start: 92, length: 4 } } } },
      { id: 'ww-s2', name: '霜跨花期', climateByPlot: { 'ww-home': { 'ww-frost': { start: 124, length: 8 } } } }
    ]
  };

  // 作者素材包：两条虚构天气带总热量相同（gddLock），霜序不同；玩家可调花期和位置
  const authorTwin = {
    id: 'pack-author-twin-frost-order',
    name: '作者素材 · 同热量双霜序',
    rhythm: 'authoring',
    description: '给地图作者的两条虚构天气带：全年总积温被 gddLock 锁定为同一数值，霜夜只压夜温不影响积温；两图霜序不同。',
    pieces: [
      {
        id: 'at-home', kind: 'home', name: '同热量原栖地',
        plot: Object.assign({}, base, {
          pollinator: { arrivalDay: 100, duration: 30 }, capacity: 0
        }),
        climate: {
          meanAnnual: 11, amplitude: 12, peakDay: 105, diurnalRange: 8,
          gddLock: { base: 5, total: 2600, window: { start: 210, length: 30 } },
          events: [
            { id: 'at-spell', type: 'warmSpell', start: 45, length: 35, delta: 6, draggable: true, label: '早春回暖' },
            { id: 'at-frost', type: 'frostNight', start: 100, length: 4, delta: -14, nightOnly: true, draggable: true, label: '霜冻' }
          ]
        }
      },
      {
        id: 'at-refuge', kind: 'refuge', name: '转移台地',
        plot: Object.assign({}, refugePlot),
        climate: Object.assign(refugeClimate('at-r-spell'), {
          gddLock: { base: 5, total: 2600, window: { start: 210, length: 30 } }
        })
      }
    ],
    sessions: [
      { id: 'at-early', name: '霜序早（花前）', climateByPlot: { 'at-home': { 'at-frost': { start: 100, length: 4 } } } },
      { id: 'at-late', name: '霜序晚（花期内）', climateByPlot: { 'at-home': { 'at-frost': { start: 116, length: 7 } } } }
    ]
  };

  const packs = [earlyWarm, coldCorridor, warmWinter, authorTwin];
  return {
    packs,
    byId: packs.reduce((m, p) => { m[p.id] = p; return m; }, {})
  };
});
