import { decideRestore, decideStopQuestion, startShell } from '../shell/restore';

const saved = { member: 'm1.owner', state: { index: 1 } };

test('a recreated activity for the same member and role gets its pages back', () => {
  expect(decideRestore({ restored: true, member: 'm1.owner', saved })).toEqual({ state: { index: 1 }, wipe: false });
});

test('another member or role starts at Today and drops the drafts', () => {
  expect(decideRestore({ restored: true, member: 'm1.sitter', saved })).toEqual({ wipe: true });
  expect(decideRestore({ restored: true, member: 'm2.owner', saved })).toEqual({ wipe: true });
});

test('a cold start or a second mount in the same process starts at Today', () => {
  expect(decideRestore({ restored: false, member: 'm1.owner', saved })).toEqual({ wipe: true });
});

test('before the member is known nothing is restored', () => {
  expect(decideRestore({ restored: true, member: null, saved })).toEqual({ wipe: true });
});

test('the unbound stop question comes back on a recreation even when the navigation is wiped for want of a member', () => {
  for (const restored of [true, false]) {
    let clears = 0;
    decideStopQuestion({ restored, clear: () => { clears += 1; } });
    expect(decideRestore({ restored, member: null, saved: null }).wipe).toBe(true);
    expect({ restored, clears }).toEqual({ restored, clears: restored ? 0 : 1 });
  }
});

test('a signed-in shell with no member wipes the navigation on every start but keeps the stop question on a recreation', () => {
  for (const restored of [true, false]) {
    const done: string[] = [];
    const state = startShell({ restored, member: null, saved: null, wipe: () => done.push('wipe'), clearQuestion: () => done.push('clear question') });
    expect({ restored, state, done }).toEqual({ restored, state: undefined, done: restored ? ['wipe'] : ['clear question', 'wipe'] });
  }
});
