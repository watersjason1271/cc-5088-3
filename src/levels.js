/*
 * 关卡数据。气候为正弦年循环：meanAnnual + amplitude·sin(2π(d−peakDay)/365)，
 * 峰值日 ≈ peakDay+91（peakDay=105 时峰值在 7 月中旬、谷值在 1 月中旬）。
 * 事件类型：coldSnap 寒潮（日均+夜温同降，拖慢积温）、frostNight 霜夜（只降夜温，冻伤花序）、
 * warmSpell 暖段、warmWinter 暖冬（整个冬季增温，削弱需冷量累积）。
 * UMD：浏览器 window.PhenoLevels，Node require。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PhenoLevels = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // 有早春和晚霜的山谷：缩到三片地块（南坡 / 北坡 / 谷底）
  const valley = {
    id: 'valley-early-spring-late-frost',
    name: '有早春和晚霜的山谷',
    description: '三片地块共享山谷气候：早春回暖催花，晚霜在花期内冻伤花序；访花者按光周期到场，不随寒潮移动。',
    plots: [
      {
        id: 'south', name: '南坡',
        baseTemp: 5, chillRequirement: 55, gddRequirement: 160, flowerDuration: 12,
        frostThreshold: -2,
        pollinator: { arrivalDay: 100, duration: 30 },
        prevSeasonGDD: 1800,
        climate: {
          meanAnnual: 11, amplitude: 12, peakDay: 105, diurnalRange: 8,
          events: [
            { id: 'spell-s', type: 'warmSpell', start: 50, length: 31, delta: 6, draggable: true, label: '早春回暖' },
            { id: 'snap-s', type: 'coldSnap', start: 70, length: 7, delta: -9, draggable: true, label: '早春寒潮' },
            { id: 'frost-s', type: 'frostNight', start: 121, length: 4, delta: -14, nightOnly: true, draggable: true, label: '晚霜' }
          ]
        }
      },
      {
        id: 'north', name: '北坡',
        baseTemp: 5, chillRequirement: 45, gddRequirement: 150, flowerDuration: 12,
        frostThreshold: -2,
        pollinator: { arrivalDay: 105, duration: 30 },
        prevSeasonGDD: 1400,
        climate: {
          meanAnnual: 9.5, amplitude: 12, peakDay: 105, diurnalRange: 8,
          events: [
            { id: 'snap-n', type: 'coldSnap', start: 96, length: 6, delta: -8, draggable: true, label: '倒春寒' },
            { id: 'frost-n', type: 'frostNight', start: 130, length: 4, delta: -13, nightOnly: true, draggable: true, label: '晚霜' }
          ]
        }
      },
      {
        id: 'floor', name: '谷底',
        baseTemp: 5, chillRequirement: 55, gddRequirement: 140, flowerDuration: 12,
        frostThreshold: -2,
        pollinator: { arrivalDay: 100, duration: 30 },
        prevSeasonGDD: 1600,
        prevSeasonGDDEstimate: 2400, // 日历沿用的旧估计偏高 → 实际结种会触发回算诊断
        climate: {
          meanAnnual: 10.5, amplitude: 12, peakDay: 105, diurnalRange: 12,
          events: [
            { id: 'spell-v', type: 'warmSpell', start: 55, length: 26, delta: 5, draggable: true, label: '早春回暖' },
            { id: 'frost-v', type: 'frostNight', start: 112, length: 5, delta: -10, nightOnly: true, draggable: true, label: '晚霜' }
          ]
        }
      }
    ],
    years: [
      { name: '常年', plotEvents: {}, addEvents: {} },
      {
        name: '晚霜更晚',
        plotEvents: {
          south: { 'frost-s': { start: 127 } },
          north: { 'frost-n': { start: 136 } },
          floor: { 'frost-v': { start: 118 } }
        },
        addEvents: {}
      },
      {
        name: '暖冬接早春寒潮',
        plotEvents: {
          south: { 'snap-s': { start: 45, delta: -10 } },
          north: { 'snap-n': { start: 50, delta: -9 } }
        },
        addEvents: {
          south: [
            { id: 'ww-s-1', type: 'warmWinter', start: 335, length: 31, delta: 8, label: '暖冬' },
            { id: 'ww-s-2', type: 'warmWinter', start: 1, length: 65, delta: 8, label: '暖冬' }
          ],
          north: [
            { id: 'ww-n-1', type: 'warmWinter', start: 335, length: 31, delta: 8, label: '暖冬' },
            { id: 'ww-n-2', type: 'warmWinter', start: 1, length: 65, delta: 8, label: '暖冬' }
          ],
          floor: [
            { id: 'ww-v-1', type: 'warmWinter', start: 335, length: 31, delta: 8, label: '暖冬' },
            { id: 'ww-v-2', type: 'warmWinter', start: 1, length: 65, delta: 8, label: '暖冬' }
          ]
        }
      }
    ]
  };

  // 暖冬接早春寒潮：单地块对照，核实开花窗口与当季积温对应
  const warmWinterSnap = {
    id: 'warm-winter-early-snap',
    name: '暖冬接早春寒潮',
    description: '对照同一地块：常年 vs 暖冬接早春寒潮。暖冬削弱需冷量、推迟休眠解除；寒潮再拖慢当季积温。',
    plots: [
      {
        id: 'basin', name: '川地',
        baseTemp: 5, chillRequirement: 100, gddRequirement: 140, flowerDuration: 12,
        frostThreshold: -2,
        pollinator: { arrivalDay: 100, duration: 30 },
        prevSeasonGDD: 1700,
        climate: {
          meanAnnual: 13.5, amplitude: 11, peakDay: 105, diurnalRange: 8,
          events: []
        }
      }
    ],
    years: [
      { name: '常年对照', plotEvents: {}, addEvents: {} },
      {
        name: '暖冬接早春寒潮',
        plotEvents: {},
        addEvents: {
          basin: [
            { id: 'ww-b-1', type: 'warmWinter', start: 335, length: 31, delta: 6, label: '暖冬' },
            { id: 'ww-b-2', type: 'warmWinter', start: 1, length: 65, delta: 6, label: '暖冬' },
            { id: 'snap-b', type: 'coldSnap', start: 80, length: 9, delta: -10, draggable: true, label: '早春寒潮' }
          ]
        }
      }
    ]
  };

  // 两片生境：相同总积温（gddLock 锁定），寒潮先后不同，观察花期是否受休眠状态影响
  const twinHabitats = {
    id: 'twin-habitats',
    name: '两片生境 · 同积温不同寒潮先后',
    description: '甲乙两片生境全年总积温被锁定为同一数值；甲的寒潮在休眠季、乙的寒潮在解除休眠之后。',
    plots: [
      {
        id: 'hab-a', name: '生境甲（寒潮在休眠季）',
        baseTemp: 5, chillRequirement: 45, gddRequirement: 220, flowerDuration: 12,
        frostThreshold: -2,
        pollinator: { arrivalDay: 78, duration: 25 },
        prevSeasonGDD: 1700,
        climate: {
          meanAnnual: 18, amplitude: 8.5, peakDay: 105, diurnalRange: 8,
          gddLock: { base: 5, total: 4400, window: { start: 210, length: 30 } },
          events: [
            { id: 'snap-a', type: 'coldSnap', start: 20, length: 9, delta: -5, draggable: true, label: '休眠季寒潮' }
          ]
        }
      },
      {
        id: 'hab-b', name: '生境乙（寒潮在解除后）',
        baseTemp: 5, chillRequirement: 45, gddRequirement: 220, flowerDuration: 12,
        frostThreshold: -2,
        pollinator: { arrivalDay: 78, duration: 25 },
        prevSeasonGDD: 1700,
        climate: {
          meanAnnual: 18, amplitude: 8.5, peakDay: 105, diurnalRange: 8,
          gddLock: { base: 5, total: 4400, window: { start: 210, length: 30 } },
          events: [
            { id: 'snap-b', type: 'coldSnap', start: 75, length: 9, delta: -5, draggable: true, label: '花前寒潮' }
          ]
        }
      }
    ],
    years: [
      { name: '对照年', plotEvents: {}, addEvents: {} }
    ]
  };

  return { levels: [valley, warmWinterSnap, twinHabitats], byId: {
    [valley.id]: valley,
    [warmWinterSnap.id]: warmWinterSnap,
    [twinHabitats.id]: twinHabitats
  } };
});
