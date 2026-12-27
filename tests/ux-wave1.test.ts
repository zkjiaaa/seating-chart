import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareGuestsForAlphabeticalPoster as compare, createValidatedPinyinCollator, getAlphabetBucket, getLastNameSortKey, resolveAlphabetBucket, buildSeatSlotMap } from '../src/lib/seating-utils';
import type { Guest, SeatingTable } from '../src/lib/types';
const read = (path: string) => readFileSync(path, 'utf8');
const planner = read('src/components/SeatingPlanner.tsx');
const names = ['张伟', '张\u200b伟', 'Zhang', '曾明', 'Zoe Zhang', '李四', 'Lee', 'Émile', 'E\u0301mile', '🎉 VIP', '123'];
test('mixed script order is antisymmetric, transitive and independent of input order', () => {
  for (const a of names) for (const b of names) {
    assert.equal(Math.sign(compare(a, b)) + Math.sign(compare(b, a)), 0);
    for (const c of names) if (compare(a, b) <= 0 && compare(b, c) <= 0) assert.ok(compare(a, c) <= 0);
  }
  const sorted = [...names].sort(compare);
  for (let i = 0; i < names.length; i++) assert.deepEqual([...names.slice(i), ...names.slice(0, i)].reverse().sort(compare), sorted);
  const buckets = sorted.map(n => getAlphabetBucket(getLastNameSortKey(n)));
  const headings = buckets.filter((b, i) => i === 0 || b !== buckets[i - 1]);
  assert.equal(new Set(headings).size, headings.length);
  assert.equal(headings.at(-1), '#');
  assert.ok(headings.indexOf('Z') < headings.indexOf('#'));
  assert.match(read('src/lib/pdf-export/renderer.ts'), /compareGuestsForAlphabeticalPoster\(a.name, b.name\)/);
});
test('collator validation rejects silent fallbacks and exceptions without global mutation', () => {
  const factory = (locale: string, compareFn: (a: string, b: string) => number) => {
    class Fake {
      static supportedLocalesOf() { return ['zh']; }
      resolvedOptions() { return { locale }; }
      compare = compareFn;
    }
    return Fake as unknown as typeof Intl.Collator;
  };
  assert.ok(createValidatedPinyinCollator());
  assert.equal(createValidatedPinyinCollator(factory('en-US', (a, b) => a.localeCompare(b))), null);
  assert.equal(createValidatedPinyinCollator(factory('zh', () => 0)), null);
  assert.equal(createValidatedPinyinCollator(factory('zh', () => { throw Error('ICU'); })), null);
  class Unsupported { static supportedLocalesOf() { return []; } }
  assert.equal(createValidatedPinyinCollator(Unsupported as unknown as typeof Intl.Collator), null);
  for (const [name, bucket] of Object.entries({ 曾: 'Z', 覃: 'Q', 翟: 'Z', 单: 'S', 解: 'X', 查: 'Z', 仇: 'Q', 朴: 'P', 区: 'O', 缪: 'M', 盖: 'G', 繁: 'P', '𠮷': 'J' })) assert.equal(resolveAlphabetBucket(name, null), bucket);
  assert.equal(resolveAlphabetBucket('张', null), '#');
});
test('code points, accents and Chinese place-card sort keys preserve name order', () => {
  for (const name of ['㐀', '𠀀', '鿿', '🎉', '\ud840', '', '123']) assert.equal(getAlphabetBucket(name), '#');
  assert.equal(getAlphabetBucket('𠮷明'), 'J');
  assert.equal(getAlphabetBucket(' E\u0301mile'), 'E');
  assert.equal(getLastNameSortKey(' 张   伟 '), '张 伟');
  assert.equal(getLastNameSortKey('张 伟 Jr.'), '张 伟 Jr.');
  assert.equal(getLastNameSortKey('Zoe Zhang'), 'zhang, zoe');
});
test('export defaults preserve explicit overrides and pending return consumes only its snapshot', () => {
  assert.match(read('src/components/ExportStudioModal.tsx'), /initialExportOptions\?\.sortMode \?\? \(locale === "zh" \? "by-table" : "alphabetical"\)/);
  const effect = planner.slice(planner.indexOf('if (!hydrated || checkoutBusy) return;'), planner.indexOf('}, [hydrated, checkoutBusy, hasPro]'));
  assert.match(effect, /if \(!pending.reopenExport\) consumePendingReturn\(\)/);
  const callback = effect.slice(effect.indexOf('window.setTimeout'));
  for (const field of ['savedAt', 'pathname']) assert.ok(callback.includes(`current.${field} !== pending.${field}`));
  assert.match(callback, /JSON.stringify\(current.exportOptions\) !== JSON.stringify\(pending.exportOptions\)/);
  assert.ok(callback.indexOf('consumePendingReturn()') > callback.indexOf('return;'));
  assert.match(callback, /setInitialExportOptions\(current.exportOptions\)/);
});
test('seat occupancy uses resolved slots, including duplicates and stale table IDs', () => {
  const table = { id: 't', capacity: 3 } as SeatingTable;
  const guests = [{ id: 'a', tableId: 't', seatIndex: 0 }, { id: 'b', tableId: 't', seatIndex: 0 }, { id: 'c', tableId: 'missing', seatIndex: 1 }] as Guest[];
  const slots = buildSeatSlotMap(table, guests);
  assert.equal(slots.filter(Boolean).length, 2);
  assert.equal(new Set(slots.filter(Boolean).map(g => g!.id)).size, 2);
  assert.match(planner, /const slots = buildSeatSlotMap\(table, activePlan.guests\);\s*tableOccupancy.set\(table.id, slots.filter\(Boolean\).length\);\s*slots.forEach/);
  assert.match(planner, /return \{ seatNumbers: numbers, tableOccupancy \}/);
});
test('directory, mobile alerts and navigation retain required interaction contracts', () => {
  const helper = planner.slice(planner.indexOf('const showGuestIssues'), planner.indexOf('const defaultAssignTableId'));
  for (const line of ['setSearchQuery("")', 'setSidebarView("guests")', 'setGuestFilter(filter)', 'setMobileTab("guests")']) assert.ok(helper.includes(line));
  for (const filter of ['split', 'conflicts']) assert.equal(planner.split(`showGuestIssues("${filter}")`).length - 1, 2);
  const imports = planner.slice(planner.indexOf('<details ref={importMenuRef}'), planner.indexOf('</details>', planner.indexOf('<details ref={importMenuRef}')));
  assert.doesNotMatch(imports, /newGuestName|detailsOpen|type="submit"/);
  assert.match(planner, /onClick=\{\(\) => editGuest\(guest.id\)\} className="min-w-0 truncate/);
  const nav = read('src/components/Navbar.tsx');
  for (const utility of ['lg:absolute', 'lg:flex', 'lg:hidden']) assert.ok(nav.includes(utility));
  assert.doesNotMatch(nav, /xl:(absolute|flex|hidden)/);
  assert.equal(nav.match(/<Account \/>/g)?.length, 2);
  assert.doesNotMatch(planner, /max-sm:row-start-3/);
});
