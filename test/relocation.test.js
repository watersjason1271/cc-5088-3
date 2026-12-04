/*
 * 霜冻迁移、制作源稿与逐日观察用例。运行：npm test
 * 覆盖：
 *  - 三份不同气候节奏挑战包（早春暖谷 / 倒春寒走廊 / 暖冬台地）；
 *  - 霜冻跨过开花时刻前后各一局：操作相同，结实、可迁移名额、下季地块不同；
 *  - 回拨天气：已开放批次锁定，不能再次获得收益；
 *  - 同热量双霜序两张图与两种可达策略（跨季成活账复核）；
 *  - 源件替换 → 重算 → 引用链追踪 → 还原初始样例；
 *  - 逐日观察错开花期的一年。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/engine.js');
const R = require('../src/relocation.js');
const S = require('../src/source-loader.js');
const D = require('../src/daily.js');
const Assets = require('../assets/phenology-packs/index.js');
const Levels = require('../src/levels.js');

function relocationInput(pack, sessionId, action, moveCount) {
  const lv = S.buildLevelFromPack(pack);
  const homePiece = pack.pieces.find(p => p.kind === 'home');
  const refugePiece = pack.pieces.find(p => p.kind === 'refuge');
  return {
    homePlot: lv.plots.find(p => p.id === homePiece.id),
    homeClimate: S.resolvePackClimate(pack, sessionId, homePiece.id, null),
    refugePlot: lv.plots.find(p => p.id === refugePiece.id),
    refugeClimate: S.resolvePackClimate(pack, sessionId, refugePiece.id, null),
    action,
    moveCount
  };
}

function homeRow(session) {
  const homeId = session.clusters[0].homePlotId;
  return session.ledger.find(l => l.plotId === homeId);
}

test('素材包结构：三份气候节奏包 + 一份作者包，源件与年份引用完整', () => {
  assert.equal(Assets.packs.length, 4);
  const rhythms = Assets.packs.map(p => p.rhythm);
  assert.deepEqual(rhythms, ['early-warm', 'cold-snap', 'warm-winter', 'authoring']);
  for (const pack of Assets.packs) {
    assert.equal(pack.pieces.length, 2, `${pack.id} 应有原栖地+庇护地两个源件`);
    assert.ok(pack.pieces.some(p => p.kind === 'home') && pack.pieces.some(p => p.kind === 'refuge'));
    const pieceIds = new Set(pack.pieces.map(p => p.id));
    for (const s of pack.sessions) {
      for (const pid of Object.keys(s.climateByPlot || {})) {
        assert.ok(pieceIds.has(pid), `${pack.id}/${s.id} 引用未知源件 ${pid}`);
        const piece = pack.pieces.find(p => p.id === pid);
        for (const evId of Object.keys(s.climateByPlot[pid])) {
          assert.ok(piece.climate.events.some(ev => ev.id === evId), `${pack.id} 年份覆盖未知事件 ${evId}`);
        }
      }
    }
  }
});

test('霜冻跨过开花时刻前后各存一局：操作相同，名额/结实/下季地块均不同', () => {
  const pack = Assets.byId['pack-early-warm-valley'];
  const before = R.runRelocation(relocationInput(pack, 'ew-s1', 'move', 20));
  const across = R.runRelocation(relocationInput(pack, 'ew-s2', 'move', 20));

  // 预报均存在，且预报日在霜窗之前 lead 天
  assert.ok(before.forecast && across.forecast);
  assert.equal(before.forecast.forecastDay, before.forecast.window.start - before.forecast.lead);
  assert.equal(across.forecast.forecastDay, across.forecast.window.start - across.forecast.lead);

  // 可迁移名额不同：花前局无开放批次，跨花期局有已开放且不可迁移的批次
  assert.equal(before.quota.openExcluded, 0);
  assert.ok(across.quota.openExcluded > 0, '跨花期局预报当日应有已开放花簇');
  assert.notEqual(before.quota.total, across.quota.total);

  // 操作相同（都迁 20 簇），结实数量不同
  assert.notEqual(before.totalSeeds, across.totalSeeds);
  assert.ok(before.totalSeeds > across.totalSeeds);

  // 下季可用地块不同：跨花期局原栖地全损、地块不可用，庇护地因迁入存活而启用
  const beforeHome = before.nextSeasonPlots.find(p => p.plotId === 'ew-home');
  const acrossHome = across.nextSeasonPlots.find(p => p.plotId === 'ew-home');
  assert.equal(beforeHome.available, true);
  assert.equal(acrossHome.available, false);
  assert.equal(across.nextSeasonPlots.find(p => p.plotId === 'ew-refuge').available, true);

  // 已开放花簇不可迁移：跨花期局锁定批次仍在原栖地且被霜损
  const locked = across.clusters.filter(c => c.openAtForecast);
  assert.ok(locked.length > 0);
  assert.ok(locked.every(c => c.locationPlotId === 'ew-home'));
  assert.ok(locked.every(c => c.damaged));
});

test('留在原栖地：霜跨花期时原栖地绝收，下季地块不可用', () => {
  const pack = Assets.byId['pack-early-warm-valley'];
  const stay = R.runRelocation(relocationInput(pack, 'ew-s2', 'stay'));
  assert.equal(stay.moved.length, 0);
  assert.equal(homeRow(stay).surviving, 0);
  assert.equal(stay.totalSeeds, 0);
  assert.equal(stay.nextSeasonPlots.find(p => p.plotId === 'ew-home').available, false);
});

test('回拨天气重放：预报当日已开放的批次锁定原结局，不能再次获得收益', () => {
  const pack = Assets.byId['pack-early-warm-valley'];
  const across = R.runRelocation(relocationInput(pack, 'ew-s2', 'move', 20));
  const replay = R.replaySession(across, relocationInput(pack, 'ew-s1', 'move', 20));
  const freshBefore = R.runRelocation(relocationInput(pack, 'ew-s1', 'move', 20));

  assert.ok(replay.lockedIds.length > 0);
  assert.deepEqual(replay.lockedIds.sort(), across.clusters.filter(c => c.locked).map(c => c.id).sort());
  // 锁定簇保持原局的霜损结局：留在原栖地、受损、零收益
  const lockedRows = replay.clusters.filter(c => c.locked);
  assert.ok(lockedRows.every(c => c.damaged && c.seeds === 0));
  assert.ok(lockedRows.every(c => c.locationPlotId === c.homePlotId));
  // 同气候下全新结算时，这些簇本可迁移到庇护地并保持健康；回拨后被锁在原栖地维持霜损
  const lockedIdSet = new Set(replay.lockedIds);
  const freshCounterparts = freshBefore.clusters.filter(c => lockedIdSet.has(c.id));
  assert.ok(freshCounterparts.some(c => !c.damaged),
    '同气候全新结算时锁定簇本可保持健康，重放后维持原霜损结局');
  assert.ok(freshCounterparts.some(c => c.locationPlotId !== c.homePlotId),
    '同气候全新结算时锁定簇本可迁移，重放后被锁回原栖地');
  assert.equal(lockedRows.reduce((s, c) => s + c.seeds, 0), 0);
});

test('同热量双霜序：两图总积温相同而霜序不同，账目不相同', () => {
  const pack = Assets.byId['pack-author-twin-frost-order'];
  const lv = S.buildLevelFromPack(pack);
  const early = E.computeYear(lv, 0, { mode: 'A' }).bands.find(b => b.plotId === 'at-home');
  const late = E.computeYear(lv, 1, { mode: 'A' }).bands.find(b => b.plotId === 'at-home');
  assert.ok(Math.abs(early.totalSeasonGDD - late.totalSeasonGDD) < 1e-9, '两张地图总热量必须相同');
  assert.notDeepEqual(early.frostWindows, late.frostWindows);
  const sEarly = R.runRelocation(relocationInput(pack, 'at-early', 'move', 20));
  const sLate = R.runRelocation(relocationInput(pack, 'at-late', 'move', 20));
  assert.notEqual(sEarly.totalSeeds, sLate.totalSeeds);
});

test('作者包两条虚构天气带：原栖地与庇护地全年积温都锁定为同一数值', () => {
  const pack = Assets.byId['pack-author-twin-frost-order'];
  const lv = S.buildLevelFromPack(pack);
  for (let yi = 0; yi < lv.years.length; yi++) {
    const r = E.computeYear(lv, yi, { mode: 'A' });
    const gdds = r.bands.map(b => b.totalSeasonGDD);
    assert.ok(Math.abs(gdds[0] - gdds[1]) < 1e-9, '同图原栖地与庇护地总积温应相同');
    if (yi > 0) {
      const prev = E.computeYear(lv, yi - 1, { mode: 'A' }).bands.map(b => b.totalSeasonGDD);
      assert.ok(Math.abs(prev[0] - gdds[0]) < 1e-9, '两张地图（不同霜序）总积温应相同');
    }
  }
});

test('可迁移名额同时受「未开放花簇数」与「庇护地上限」约束', () => {
  const pack = Assets.byId['pack-early-warm-valley'];
  const maxInput = relocationInput(pack, 'ew-s1', 'move', 999);
  const capped = R.runRelocation(maxInput);
  assert.equal(capped.quota.total, capped.quota.destinationCap, '花前局名额受庇护地上限约束');
  assert.equal(capped.moved.length, capped.quota.destinationCap);
  const across = R.runRelocation(relocationInput(pack, 'ew-s2', 'move', 999));
  assert.equal(across.quota.total, across.quota.eligibleUnopened, '跨花期局名额受未开放花簇数约束');
  assert.equal(across.quota.total + across.quota.openExcluded, across.quota.eligibleUnopened + across.quota.openExcluded);
});

test('两种可达策略：位置策略（迁移）与花期策略（调花期）都能成活且账目不同', () => {
  const pack = Assets.byId['pack-author-twin-frost-order'];
  const lv = S.buildLevelFromPack(pack);
  const home = lv.plots.find(p => p.id === 'at-home');
  const refuge = lv.plots.find(p => p.id === 'at-refuge');
  const base = {
    homePlot: home,
    homeClimate: S.resolvePackClimate(pack, 'at-late', 'at-home', null),
    refugePlot: refuge,
    refugeClimate: S.resolvePackClimate(pack, 'at-late', 'at-refuge', null),
    action: 'move', moveCount: 20
  };
  const positionStrategy = R.runRelocation(base);
  const timingStrategy = R.runRelocation(Object.assign({}, base, {
    homeClimate: S.resolvePackClimate(pack, 'at-late', 'at-home', {
      'at-home': { 'at-spell': { start: 52 } }
    })
  }));
  assert.ok(positionStrategy.totalSeeds > 0 && timingStrategy.totalSeeds > 0, '两种策略都应可达（有结种）');
  assert.notEqual(positionStrategy.totalSeeds, timingStrategy.totalSeeds);
  assert.equal(homeRow(positionStrategy).surviving, 0, '位置策略：原栖地不留存活簇');
  assert.ok(homeRow(timingStrategy).surviving > 0, '花期策略：错开花期后原栖地有存活簇');
});

test('三份节奏包各能完成两局，且跨花期局名额被开放批次压缩', () => {
  for (const pack of Assets.packs.filter(p => p.rhythm !== 'authoring')) {
    const s1 = R.runRelocation(relocationInput(pack, pack.sessions[0].id, 'move', 20));
    const s2 = R.runRelocation(relocationInput(pack, pack.sessions[1].id, 'move', 20));
    assert.ok(s1.forecast, `${pack.id} 花前局应有霜冻预报`);
    assert.ok(s2.forecast, `${pack.id} 跨花期局应有霜冻预报`);
    assert.ok(s2.quota.openExcluded >= s1.quota.openExcluded);
    assert.ok(s1.totalSeeds > s2.totalSeeds, `${pack.id} 跨花期局应减产`);
    assert.equal(s2.nextSeasonPlots.find(p => p.plotId === s2.clusters[0].homePlotId).available, false);
  }
});

test('源件载入与 provenance：最终作品回溯到具体 piece 与事件', () => {
  const pack = Assets.byId['pack-cold-corridor'];
  const lv = S.buildLevelFromPack(pack);
  assert.equal(lv.provenance.packId, pack.id);
  const home = lv.plots.find(p => p.id === 'cc-home');
  assert.deepEqual(home._provenance.eventRefs, ['cc-spell', 'cc-snap', 'cc-frost']);
  const trace = S.traceEvent(lv, 'cc-home', 'cc-frost');
  assert.equal(trace.chain[0].ref, 'cc-frost');
  assert.ok(trace.chain.some(c => (c.to || '').includes('engine.computeSeason')));
  assert.ok(trace.affectedBandFields.includes('frostInvalidatedDays'));
});

test('独立改动一个源件并重新产生：物候带沿引用链重算，可还原初始样例', () => {
  const derived = S.fromEngineLevel(Levels.byId['warm-winter-early-snap']); // 暖冬接早春寒潮边界样例
  const baseLv = S.buildLevelFromPack(derived);
  const { pack: changedPack, revision } = S.replaceEvent(derived, 'basin', 'snap-b', { start: 95 });
  assert.equal(revision.eventId, 'snap-b');
  assert.deepEqual(revision.from, { start: 80 });
  const changedLv = S.buildLevelFromPack(changedPack);
  const diff = S.diffBands(baseLv, changedLv, 1);
  assert.ok(diff.revisions.length === 1 && diff.revisions[0].eventId === 'snap-b');
  const basin = diff.changedBands.find(d => d.plotId === 'basin');
  assert.ok(basin, '改动应沿引用传到 basin 物候带');
  assert.ok(basin.changes.some(c => c.field === 'bloomStart'), '寒潮日期变化应重算开花窗口');

  // 从物候日历回到初始样例：未修订源件重建结果与初始作品一致
  const restored = S.buildLevelFromPack(derived);
  assert.deepEqual(S.diffBands(restored, baseLv, 0).changedBands, []);
  assert.deepEqual(S.diffBands(restored, baseLv, 1).changedBands, []);
});

test('开花窗口仍与当季积温对应（原规则不被新机制破坏）', () => {
  const pack = Assets.byId['pack-author-twin-frost-order'];
  const lv = S.buildLevelFromPack(pack);
  for (let yi = 0; yi < lv.years.length; yi++) {
    const r = E.computeYear(lv, yi, { mode: 'A' });
    for (const band of r.bands) {
      const plot = lv.plots.find(p => p.id === band.plotId);
      const check = E.findBloomStart(band.temps, plot.baseTemp, band.gddRequired, band.dormancyReleaseDay);
      assert.equal(band.bloomStart, check.day, `${lv.years[yi].name}/${plot.name} 花期必须对应当季积温`);
    }
  }
});

test('逐日观察：365 个日快照标出霜日、始花、访花与重叠，并能量化错位', () => {
  // 用既有山谷关卡的暖冬年（花期与访花完全错位）演示逐日观察
  const valley = Levels.byId['valley-early-spring-late-frost'];
  const series = D.daySeries(valley, 2, 'south');
  assert.equal(series.days.length, E.DAY_COUNT);
  const startDay = series.days.find(d => d.bloomStart);
  assert.ok(startDay && startDay.day === series.milestones.bloomStart);
  assert.ok(series.days.some(d => d.frost));
  assert.ok(series.days.some(d => d.pollinatorPresent));
  const summary = D.mismatchSummary(series);
  assert.equal(summary.overlapDays, 0);
  assert.equal(summary.mismatchDays, summary.bloomDays);
  // 同一谷地另一套季节事件：常年有重叠，错位量不同
  const normal = D.daySeries(valley, 0, 'south');
  assert.ok(D.mismatchSummary(normal).overlapDays > 0);
  assert.notEqual(D.mismatchSummary(normal).mismatchDays, summary.mismatchDays);
});
