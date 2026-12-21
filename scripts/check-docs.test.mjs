import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const stamp = '<!-- last verified: 2024-02-29 -->\n';
const table = `${stamp}
| Document | Scope |
| --- | --- |
| [Index](index.md) | Routing |
`;

function check(t, files) {
	const cwd = mkdtempSync(join(tmpdir(), 'explonusa-docs-'));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	for (const [name, content] of Object.entries(files)) {
		const path = join(cwd, name);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, content);
	}
	const result = spawnSync(process.execPath, [join(import.meta.dirname, 'check-docs.mjs')], {
		cwd,
		encoding: 'utf8',
	});
	assert.ifError(result.error);
	return result;
}

test('checks nested docs, formatted and duplicate headings, images and reference links', (t) => {
	const result = check(t, {
		'docs/index.md': table + '| [Guide](sub/my%20guide.md) | Setup |',
		'docs/sub/my guide.md': `${stamp}
## Using **the** \`API\`!
## Using the API
[Again](#using-the-api-1)
![Logo](../../static/logo.svg "Demo")
\`src/main.ts:12\` and \`../index.md\`
`,
		'README.md':
			'[Setup][guide] [Notes](NOTES.md#details)\n\n[guide]: docs/sub/my%20guide.md?view=1#using-the-api',
		'NOTES.md': '# Details',
		'AGENTS.md': '[Index](/docs/index.md)',
		'.agents/skills/demo/SKILL.md': '[App](../../../src/main.ts)',
		'src/main.ts': '',
		'static/logo.svg': '',
	});
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /2 docs, 3 guides/);
});

test('ignores examples, external URLs, globs, ranges and generated build output', (t) => {
	const result = check(t, {
		'docs/index.md': `${table}
[Remote](https://example.org/missing) [Mail](mailto:test@example.org)
\`build/index.html\` \`src/*.ts\` \`e2e/1..5/tile.png\` \`/explore\` \`[example](missing.md)\`
<!-- [draft](missing.md) -->
~~~
[example](missing.md) \`src/missing.ts\`
~~~`,
	});
	assert.equal(result.status, 0, result.stderr);
});

test('requires a real first-line date and a routing entry even when linked in prose', (t) => {
	const result = check(t, {
		'docs/index.md': table + '\n[Related](sub/guide.md)',
		'docs/sub/guide.md': '<!-- last verified: 2025-02-29 -->\n# Guide',
		'docs/late.md': `# Late\n${stamp}`,
		'docs/missing.md': '# Missing',
	});
	assert.equal(result.status, 1);
	for (const file of ['sub/guide.md', 'late.md', 'missing.md']) {
		assert.ok(result.stderr.includes(`docs/${file}:1: expected`), result.stderr);
		assert.ok(
			result.stderr.includes(`missing routing table entry for docs/${file}`),
			result.stderr,
		);
	}
});

test('reports all broken targets with file and line, including guides outside docs', (t) => {
	const result = check(t, {
		'docs/index.md': table + '| [Deleted](gone.md) | Setup |\n\n[Here](#missing)',
		'README.md': '[App](docs/index.md#absent)\n![Image](static/gone.png)',
		'AGENTS.md': '`src/deleted.ts`',
		'.agents/skills/demo/SKILL.md': '[Outside](../../../../outside.md)',
	});
	assert.equal(result.status, 1);
	assert.match(result.stderr, /docs\/index.md:6: missing local target: gone.md/);
	assert.match(result.stderr, /docs\/index.md:8: missing heading: #missing/);
	assert.match(result.stderr, /README.md:1: missing heading: docs\/index.md#absent/);
	assert.match(result.stderr, /README.md:2: missing local target: static\/gone.png/);
	assert.match(result.stderr, /AGENTS.md:1: missing local target: .*src\/deleted.ts/);
	assert.match(result.stderr, /SKILL.md:1: path leaves the repository/);
});

test('fails when the index itself is absent', (t) => {
	const result = check(t, {});
	assert.equal(result.status, 1);
	assert.match(result.stderr, /docs\/index.md:1: missing documentation index/);
});

test('reports invalid destinations without aborting the other checks', (t) => {
	const result = check(t, {
		'docs/index.md': table,
		'README.md': '[Empty]()\n[Bad path](src/a%00b)\n[Bad encoding](%FF)\n[Gone](./missing.md)',
	});
	assert.equal(result.status, 1);
	assert.match(result.stderr, /README.md:1: empty link or image destination/);
	assert.match(result.stderr, /README.md:2: invalid local path/);
	assert.match(result.stderr, /README.md:3: invalid URL encoding/);
	assert.match(result.stderr, /README.md:4: missing local target/);
});
