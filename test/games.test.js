'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const CREWS = [['A', 'B'], ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L']];
const most = fields => {
  const counts = {};
  for (const s of fields) counts[s.name || s.id] = (counts[s.name || s.id] || 0) + 1;
  return Object.entries(counts).filter(([, n]) => n >= 3);
};

test('plinko: z każdego miejsca kulka dociera do każdej przegródki i nie wypada za bandę', async () => {
  const { Plinko } = await import('../public/js/ui/Plinko.js');
  for (let start = 0; start < 9; start++) for (let target = 0; target < 9; target++) for (let i = 0; i < 20; i++) {
    const path = Plinko.path(start, target);
    assert.equal(path.length, 17);
    assert.equal(path.at(-1), target);
    path.forEach((x, j) => {
      assert.ok(x >= 0 && x <= 8);
      if (j) assert.equal(Math.abs(x - path[j - 1]), 0.5);
    });
  }
});

test('plinko: wylosowana osoba zawsze ma przegródkę', async () => {
  const { Plinko } = await import('../public/js/ui/Plinko.js');
  for (const names of CREWS) for (let i = 0; i < 200; i++) {
    const { slots } = new Plinko({ names, winner: 'A' });
    assert.ok(slots.some(s => s.person && s.label === 'A'));
    assert.ok(slots.every(s => s.label));
  }
});

test('bandyta: pudło nigdy nie pokazuje trzech takich samych', async () => {
  const { SlotMachine } = await import('../public/js/ui/SlotMachine.js');
  for (const names of CREWS) for (let i = 0; i < 1000; i++) {
    assert.deepEqual(most(new SlotMachine({ names, winner: 'A' }).result(false)), []);
  }
});

test('bandyta: trójka tylko w ramce, nigdy nad nią ani pod nią', async () => {
  const { SlotMachine } = await import('../public/js/ui/SlotMachine.js');
  for (const names of CREWS) for (let i = 0; i < 1000; i++) {
    const game = new SlotMachine({ names, winner: 'A' });
    const columns = game.columns(game.result(true));
    const row = at => columns.map(stops => stops[at]);
    assert.deepEqual(most(row(1)), [['A', 3]]);
    assert.deepEqual([...most(row(0)), ...most(row(2))], []);
  }
});
