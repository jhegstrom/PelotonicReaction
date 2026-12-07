import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UserTagProfile, BrowserTagProfileRepository, programKey } from '../public/tag-profile.js';
function profile() {
  let n = 0;
  return new UserTagProfile(undefined, ['Climb', 'Endurance'], () => `user:${++n}`);
}
test('user tag names are normalized; admin and duplicate names protected', () => {
  const p = profile();
  const t = p.createTag(' Weekend   hills ');
  assert.equal(t.name, 'Weekend hills');
  assert.throws(() => p.createTag('weekend hills'), /already exists/);
  assert.throws(() => p.createTag('climb'), /admin/);
  assert.throws(() => p.renameTag('admin:climb', 'New'), /read-only/);
  assert.throws(() => p.deleteTag('admin:climb'), /read-only/);
  assert.throws(() => p.setProgramTags('program:a', ['admin:climb']), /read-only/);
});
test('rename keeps assignments, detach is local, delete cleans all including unloaded Programs', () => {
  const p = profile(),
    t = p.createTag('Weekend');
  p.addTagToProgram('program:a', t.id);
  p.addTagToProgram('program:unloaded', t.id);
  p.renameTag(t.id, 'Sunday');
  assert.equal(p.tagsForProgram('program:a')[0].name, 'Sunday');
  p.removeTagFromProgram('program:a', t.id);
  assert.equal(p.assignmentCount(t.id), 1);
  p.addTagToProgram('program:a', t.id);
  assert.equal(p.deleteTag(t.id), 2);
  assert.deepEqual(p.snapshot().programTags, {});
});
test('draft cancellation leaves saved profile untouched; stable Program ID ignores metadata edits', () => {
  const p = profile();
  const draft = p.fork();
  draft.createTag('Draft');
  assert.equal(p.tags.length, 0);
  assert.equal(programKey({ id: 'ride', name: 'Old' }), programKey({ id: 'ride', name: 'New' }));
});
test('repository persists profile separately per user and surfaces failures', async () => {
  const map = new Map(),
    storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
  const p = profile();
  const t = p.createTag('Sunday');
  p.addTagToProgram('program:a', t.id);
  const repo = new BrowserTagProfileRepository(storage);
  await repo.save(p.snapshot());
  assert.deepEqual(new UserTagProfile(await repo.load()).snapshot(), p.snapshot());
  assert.equal((await new BrowserTagProfileRepository(storage, 'another').load()).tags.length, 0);
  await assert.rejects(
    new BrowserTagProfileRepository({
      setItem() {
        throw Error('quota');
      },
    }).save(p.snapshot()),
    /quota/,
  );
  storage.setItem(repo.key, 'broken');
  await assert.rejects(repo.load());
  assert.equal(storage.getItem(repo.key), 'broken');
});
test('invalid profiles rejected before editing', () => {
  assert.throws(() => new UserTagProfile({ version: 2, tags: [], programTags: {} }), /unsupported/);
  assert.throws(
    () =>
      new UserTagProfile({ version: 1, tags: [], programTags: { 'program:a': ['user:missing'] } }),
    /invalid/,
  );
});
