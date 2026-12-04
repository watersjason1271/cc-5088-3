/*
 * 物候日历回归用例。运行：npm test
 * 覆盖：有早春和晚霜的山谷（主关卡）、暖冬接早春寒潮、两片生境同积温对照，
 * 以及「达到积温登记候选花序 / 结算霜冻后确定有效花期」两种办法。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/engine.js');
const L = require('../src/levels.js');

const valley = L.byId['valley-early-spring-late-frost'];
const warmWinter = L.byId['warm-winter-early-snap'];
const twins = L.byId['twin-habitats'];

function bandOf(yearResult, plotId) {
  return yearResult.bands.find(b => b.plotId === plotId);
}

test('关卡数据完整：地块与事件 id 唯一、日序合法、年份引用存在', () => {
  for (const level of L.levels) {
    const plotIds = new Set(level.plots.map(p => p.id));
    assert.equal(plotIds.size, level.plots.length, `${level.id} 地块 id 重复`);
    for (const plot of level.plots) {
      const evIds = new Set();
      for (const ev of plot.climate.events || []) {
        assert.ok(!evIds.has(ev.id), `${level.id}/${plot.id} 事件 id 重复: ${ev.id}`);
        evIds.add(ev.id);
        assert.ok(ev.start >= 1 && ev.start <= 365 && ev.length >= 1, `${ev.id} 日序非法`);
      }
    }
    for (const year of level.years) {
      for (const [pid, evMap] of Object.entries(year.plotEvents || {})) {
        const plot = level.plots.find(p => p.id === pid);
        assert.ok(plot, `${level.id} 年份「${year.name}」引用未知地块 ${pid}`);
        for (const evId of Object.keys(evMap)) {
          assert.ok((plot.climate.events || []).some(e => e.id === evId),
            `${level.id} 年份「${year.name}」引用未知事件 ${evId}`);
        }
      }
    }
  }
});

test('山谷关卡：物候日历交付开花窗口与结霜窗口', () => {
  const y1 = E.computeYear(valley, 0, { mode: 'A' });
  for (const b of y1.bands) {
    assert.ok(b.bloomWindow, `${b.plotName} 应有开花窗口`);
    assert.ok(b.frostWindows.length > 0, `${b.plotName} 应有结霜窗口`);
    for (const w of b.frostWindows) {
      assert.ok(w.start <= w.end && w.start >= 1 && w.end <= 365, '结霜窗口应为合法日序区间');
    }
  }
  const south = bandOf(y1, 'south');
  // 晚霜落在南坡花期内 → 当季花序部分失效
  assert.ok(south.frostInvalidatedDays.length > 0, '晚霜应使南坡当季花序失效');
  assert.ok(south.dormancyReleaseDay !== null, '南坡应解除休眠');
});

test('短寒潮推迟开放却不推迟昆虫抵达', () => {
  const base = bandOf(E.computeYear(valley, 0, { mode: 'A' }), 'south');
  // 把早春寒潮拖到解除休眠之后的积温积累期（第 85 日起）
  const moved = bandOf(E.computeYear(valley, 0, {
    mode: 'A', overrides: { south: { 'snap-s': { start: 85 } } }
  }), 'south');
  assert.ok(moved.bloomStart > base.bloomStart,
    `寒潮移至积温期应推迟开花（${base.bloomStart} → ${moved.bloomStart}）`);
  assert.equal(moved.pollinatorWindow.start, base.pollinatorWindow.start,
    '访花者到场日不随寒潮移动');
});

test('授粉系统按 花期∩结霜∩访花 交集结算果实', () => {
  const south = valley.plots.find(p => p.id === 'south');
  const climate = E.resolveClimate(south, valley.years[0], null);
  // 访花者花期后才到 → 无交集 → 不形成果实
  const late = E.computeSeason(Object.assign({}, south, {
    pollinator: { arrivalDay: 200, duration: 20 }
  }), climate, { mode: 'A' });
  assert.equal(late.overlapDays.length, 0);
  assert.equal(late.fruitSet, 0);
  // 访花窗口覆盖花期 → 形成果实
  const normal = E.computeSeason(south, climate, { mode: 'A' });
  assert.ok(normal.overlapDays.length > 0 && normal.fruitSet > 0);
  // 在花期内叠加霜夜 → 有效花期缩短 → 结种下降
  const frosted = E.computeSeason(south, Object.assign({}, climate, {
    events: climate.events.concat([
      { id: 'extra-frost', type: 'frostNight', start: normal.bloomStart + 1, length: 3, delta: -14, nightOnly: true }
    ])
  }), { mode: 'A' });
  assert.ok(frosted.seedSet < normal.seedSet, '花期内霜夜应降低结种');
});

test('两年总积温相同但末次寒潮日期不同 → 开花与访花重叠量不同', () => {
  const south = valley.plots.find(p => p.id === 'south');
  const mk = snapStart => ({
    meanAnnual: 11, amplitude: 12, peakDay: 105, diurnalRange: 8,
    gddLock: { base: 5, total: 2600, window: { start: 210, length: 30 } },
    events: [
      { id: 'spell', type: 'warmSpell', start: 50, length: 31, delta: 6 },
      { id: 'snap', type: 'coldSnap', start: snapStart, length: 7, delta: -9 }
    ]
  });
  const yearA = E.computeSeason(south, mk(70), { mode: 'A' });   // 末次寒潮第 76 日
  const yearB = E.computeSeason(south, mk(110), { mode: 'A' });  // 末次寒潮第 116 日
  assert.ok(Math.abs(yearA.totalSeasonGDD - yearB.totalSeasonGDD) < 1e-9,
    '两年总积温必须相同');
  assert.ok(yearA.bloomStart !== null && yearB.bloomStart !== null);
  assert.notEqual(yearA.overlapDays.length, yearB.overlapDays.length,
    `总积温相同但寒潮日期不同，重叠量应不同（${yearA.overlapDays.length} vs ${yearB.overlapDays.length}）`);
});

test('暖冬接早春寒潮：开花窗口与当季积温对应，休眠解除与花序损害可区分', () => {
  const y1 = bandOf(E.computeYear(warmWinter, 0, { mode: 'A' }), 'basin');
  const y2 = bandOf(E.computeYear(warmWinter, 1, { mode: 'A' }), 'basin');
  // 暖冬削弱需冷量 → 休眠解除推迟
  assert.ok(y2.dormancyReleaseDay > y1.dormancyReleaseDay,
    `暖冬应推迟解除（${y1.dormancyReleaseDay} → ${y2.dormancyReleaseDay}）`);
  // 开花窗口与当季积温对应：自解除日起累积 GDD 达到需求的首日即始花日
  const recomputed = E.findBloomStart(y2.temps, 5, y2.gddRequired, y2.dormancyReleaseDay);
  assert.equal(y2.bloomStart, recomputed.day, '开花窗口必须对应当季积温');
  // 暖冬年无霜害：是休眠解除问题而非花序损害
  assert.ok(!y2.diagnostics.some(d => d.code === 'INFLORESCENCE_DAMAGED'));
  assert.equal(y2.frostInvalidatedDays.length, 0);
  // 全年平均温度相同 ≠ 相同结局：构造年均温一致但分布均匀的对照
  const meanOf = temps => temps.reduce((s, t) => s + t.mean, 0) / temps.length;
  const plot = warmWinter.plots[0];
  const y2Climate = E.resolveClimate(plot, warmWinter.years[1], null);
  const y2Mean = meanOf(E.buildDailyTemps(y2Climate));
  const baseMean = meanOf(E.buildDailyTemps(plot.climate));
  const control = Object.assign({}, plot.climate, {
    meanAnnual: plot.climate.meanAnnual + (y2Mean - baseMean), events: []
  });
  const controlBand = E.computeSeason(plot, control, { mode: 'A' });
  const ctrlMean = meanOf(E.buildDailyTemps(control));
  assert.ok(Math.abs(ctrlMean - y2Mean) < 1e-9, '对照年年均温应与暖冬年一致');
  assert.notEqual(controlBand.bloomStart, y2.bloomStart,
    `年均温相同但分布不同，花期应不同（均匀 ${controlBand.bloomStart} vs 暖冬寒潮 ${y2.bloomStart}）`);
});

test('两片生境：相同总积温、寒潮先后不同 → 花期受休眠状态影响', () => {
  const r = E.computeYear(twins, 0, { mode: 'A' });
  const a = bandOf(r, 'hab-a');
  const b = bandOf(r, 'hab-b');
  assert.ok(Math.abs(a.totalSeasonGDD - b.totalSeasonGDD) < 1e-9,
    `两片生境总积温必须相同（${a.totalSeasonGDD} vs ${b.totalSeasonGDD}）`);
  assert.notEqual(a.dormancyReleaseDay, b.dormancyReleaseDay,
    '寒潮先后不同 → 休眠解除日不同');
  assert.notEqual(a.bloomStart, b.bloomStart,
    `相同总积温下花期仍不同（甲 ${a.bloomStart} vs 乙 ${b.bloomStart}）`);
  assert.notEqual(a.overlapDays.length, b.overlapDays.length,
    '访花重叠量随花期错位而不同');
});

test('晚霜使当季花序失效；办法A与办法B交付不同、物理结种一致', () => {
  const a = bandOf(E.computeYear(valley, 0, { mode: 'A' }), 'south');
  const b = bandOf(E.computeYear(valley, 0, { mode: 'B' }), 'south');
  // 办法A：达到积温当日登记候选花序，发布完整花期
  assert.equal(a.registeredAtDay, a.bloomStart);
  assert.equal(a.registeredCandidates, 45); // 前季积温 1800 / 40
  assert.deepEqual(a.publishedWindow, a.bloomWindow);
  assert.ok(a.frostInvalidatedDays.length > 0, '晚霜应使部分花序失效');
  assert.ok(a.basis.includes('办法A'), '物候带须注明计算依据');
  // 办法B：霜冻结算后再确定有效花期，有效花期不含霜日
  const frostSet = new Set(b.frostDays);
  assert.ok(b.effectiveBloomDays.every(d => !frostSet.has(d)), '有效花期不得包含霜日');
  assert.ok(b.registeredAtDay >= Math.max(...b.frostInvalidatedDays),
    '办法B须在花期内最后霜日之后结算');
  assert.ok(b.effectiveBloomDays.length < a.bloomWindow.end - a.bloomWindow.start + 1);
  assert.ok(b.basis.includes('办法B'));
  // 两种办法的物理结种一致（差异在交付物，不在生理）
  assert.equal(a.seedSet, b.seedSet);
  assert.equal(a.fruitSet, b.fruitSet);
});

test('实际结种量偏离期望时提示回算前季积温；当季霜冻可解释的偏差不提示', () => {
  const y1 = E.computeYear(valley, 0, { mode: 'A' });
  const floor = bandOf(y1, 'floor'); // 前季积温真值 1600，日历估计 2400
  const recalc = floor.diagnostics.find(d => d.code === 'RECALC_PREV_SEASON_GDD');
  assert.ok(recalc, '谷底实际结种显著低于模型期望，应提示回算前季积温');
  assert.ok(recalc.suggestedPrevSeasonGDD < 2400, '建议值应低于错误的高估计');
  assert.ok(Math.abs(recalc.suggestedPrevSeasonGDD - 1600) <= 80,
    `建议值应接近真值 1600（实际 ${recalc.suggestedPrevSeasonGDD}）`);
  const south = bandOf(y1, 'south'); // 估计准确，低结种由当季晚霜解释
  assert.ok(south.seedSet < 45 * 10, '南坡确有晚霜造成的减产');
  assert.ok(!south.diagnostics.some(d => d.code === 'RECALC_PREV_SEASON_GDD'),
    '当季霜冻已解释的减产不应触发前季积温回算');
});

test('山谷逐年推进：暖冬年物候带呈现休眠解除大幅提前、访花错位绝收', () => {
  const y3 = bandOf(E.computeYear(valley, 2, { mode: 'A' }), 'south');
  const y1 = bandOf(E.computeYear(valley, 0, { mode: 'A' }), 'south');
  assert.ok(y3.dormancyReleaseDay !== null);
  assert.ok(y3.bloomStart < y1.bloomStart, '暖冬年开花大幅提前');
  assert.equal(y3.overlapDays.length, 0, '花期与访花窗口完全错位');
  assert.equal(y3.seedSet, 0, '无重叠则无结种');
  // 访花者到场日仍不受寒潮/暖冬影响
  assert.equal(y3.pollinatorWindow.start, y1.pollinatorWindow.start);
});
