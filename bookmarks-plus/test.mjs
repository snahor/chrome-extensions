import assert from 'node:assert/strict';
import { compile, flatten, buildFolders } from './query.js';
const tree = [{ title: '', children: [{ title: 'Bar', children: [
  { id: '1', title: 'Foo Home', url: 'https://www.foo.com/a', dateAdded: new Date(2024, 4, 17).getTime() },
  { id: '2', title: 'Other', url: 'https://notfoo.com/', dateAdded: new Date(2022, 0, 2).getTime() },
  { id: '3', title: 'Hello World', url: 'https://x.org/foo', dateAdded: new Date(2024, 5, 1).getTime() },
]}]}];
const all = flatten(tree);
const ids = q => all.filter(compile(q)).map(b => b.id);
assert.deepEqual(ids('domain:foo.com'), ['1']);       // subdomain matches, notfoo.com doesn't
assert.deepEqual(ids('-domain:foo.com'), ['2', '3']);
assert.deepEqual(ids('foo'), ['1', '2', '3']);
assert.deepEqual(ids('title:"hello world"'), ['3']);
assert.deepEqual(ids('folder:bar after:2024-05'), ['3']);
assert.deepEqual(ids('on:2024-05-17'), ['1']);
assert.deepEqual(ids('before:2023'), ['2']);
assert.equal(all[0].path, 'Bar');
assert.deepEqual(all.filter(b => b.anc.includes('7')).length, 0);
const ft = [{ id: '0', title: '', children: [{ id: '1', title: 'Bar', children: [{ id: '2', title: 'Sub', children: [{ id: '9', title: 'x', url: 'http://a' }] }, { id: '8', title: 'y', url: 'http://b' }] }] }];
const [bar] = buildFolders(ft);
assert.equal(bar.count, 2); assert.equal(bar.children[0].count, 1);
assert.deepEqual(flatten(ft)[0].anc, ['0', '1', '2']);
console.log('ok');
const a2 = flatten([{ id: '0', title: '', children: [{ id: '1', title: 'Bar', children: [
  { id: 'a', title: 't', url: 'http://a', dateAdded: 0 },
  { id: 'b', title: 't', url: 'http://b', dateAdded: 0 }] }, { id: '2', title: 'Bar2', children: [{ id: 'c', title: 't', url: 'http://c', dateAdded: 0 }] }] }]);
assert.deepEqual(a2.filter(compile('folder:"bar / x"')).length, 0);
assert.deepEqual(a2.filter(compile('folder:"Bar"')).map(b => b.id), ['a', 'b', 'c']); // single word stays a substring
console.log('ok2');
