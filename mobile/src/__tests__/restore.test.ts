import { decideRestore, decideStopQuestion } from '../shell/restore';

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

test('the unbound stop question comes back only on a recreation, and a signed-in mount leaves the decision to the shell', () => {
  for (const [loggedIn, restored, taken, cleared] of [[false, true, 1, 0], [false, false, 1, 1], [true, false, 0, 0]] as const) {
    let takes = 0;
    let clears = 0;
    decideStopQuestion({ loggedIn, takeRestored: () => { takes += 1; return restored; }, clear: () => { clears += 1; } });
    expect({ loggedIn, restored, takes, clears }).toEqual({ loggedIn, restored, takes: taken, clears: cleared });
  }
});
