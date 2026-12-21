import { globSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import GithubSlugger from 'github-slugger';
import MarkdownIt from 'markdown-it';

const markdown = new MarkdownIt({ html: true });
const root = realpathSync('.');
const index = 'docs/index.md';
const docs = files('docs/**/*.[mM][dD]');
const guides = files(['README.md', 'AGENTS.md', '.agents/skills/**/SKILL.md']);
const routed = new Set();
const headings = new Map();
const references = [];
const errors = [];

function files(patterns) {
	return globSync(patterns, { withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => relative(root, resolve(entry.parentPath, entry.name)).replaceAll(sep, '/'))
		.sort();
}

function validStamp(source) {
	const date = /^<!-- last verified: (\d{4}-\d{2}-\d{2}) -->(?:\r?\n|$)/.exec(source)?.[1];
	return date && new Date(date).toJSON()?.slice(0, 10) === date;
}

// Code spans use repository paths or explicit ./ and ../ paths. Bare names can
// also describe prototypes, example outputs or screenshots outside the checkout.
function codePath(text) {
	if (!/^(?:src|static|scripts|e2e|docs|\.agents|\.{1,2})\//.test(text)) return;
	if (/[*?{}<>]|\d\.\.\d/.test(text)) return;
	const path = text.replace(/:\d+(?::\d+)?$/, '');
	return path.startsWith('./') || path.startsWith('../') ? path : `/${path}`;
}

function scan(file, headingsOnly = false) {
	const source = readFileSync(file, 'utf8');
	if (!headingsOnly && file.startsWith('docs/') && !validStamp(source)) {
		errors.push(`${file}:1: expected <!-- last verified: YYYY-MM-DD --> with a valid date`);
	}

	const slugger = new GithubSlugger();
	const anchors = new Set();
	const tokens = markdown.parse(source, {});
	let line = 1;
	for (const [i, block] of tokens.entries()) {
		// Table cells inherit the row's source line.
		if (block.map) line = block.map[0] + 1;
		if (block.type !== 'inline') continue;
		if (tokens[i - 1]?.type === 'heading_open') {
			const title = block.children
				.filter((part) => part.type === 'text' || part.type === 'code_inline')
				.map((part) => part.content)
				.join('');
			anchors.add(slugger.slug(title));
		}
		if (headingsOnly) continue;
		// Only links in the document column count as routes, not incidental mentions.
		const firstCell = tokens[i - 1]?.type === 'td_open' && tokens[i - 2]?.type === 'tr_open';
		for (const part of block.children) {
			if (part.type === 'softbreak' || part.type === 'hardbreak') line++;
			const route = file === index && firstCell && part.type === 'link_open';
			let href;
			if (part.type === 'link_open') href = part.attrGet('href');
			if (part.type === 'image') href = part.attrGet('src');
			if (part.type === 'code_inline') href = codePath(part.content);
			if (href === '') {
				errors.push(`${file}:${line}: empty link or image destination`);
			} else if (href && !/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) {
				references.push({ file, line, href, route });
			}
		}
	}
	headings.set(file, anchors);
}

function insideRoot(path) {
	const name = relative(root, path);
	return !isAbsolute(name) && name !== '..' && !name.startsWith(`..${sep}`);
}

function checkReference({ file, line, href, route }) {
	const prefix = `${file}:${line}:`;
	let path, anchor;
	try {
		const [destination, ...fragment] = href.split('#');
		path = decodeURIComponent(destination.split('?')[0]);
		anchor = decodeURIComponent(fragment.join('#'));
	} catch {
		errors.push(`${prefix} invalid URL encoding: ${href}`);
		return;
	}
	if (path.includes('\0')) {
		errors.push(`${prefix} invalid local path: ${href}`);
		return;
	}
	let target = resolve(file);
	if (path)
		target = path.startsWith('/') ? resolve(root, `.${path}`) : resolve(dirname(file), path);
	if (!insideRoot(target)) {
		errors.push(`${prefix} path leaves the repository: ${href}`);
		return;
	}
	const info = statSync(target, { throwIfNoEntry: false });
	if (!info || (path.endsWith('/') && !info.isDirectory())) {
		errors.push(`${prefix} missing local target: ${href}`);
		return;
	}
	if (!insideRoot(realpathSync(target))) {
		errors.push(`${prefix} symlink leaves the repository: ${href}`);
		return;
	}
	const name = relative(root, target).replaceAll(sep, '/');
	if (route && path) routed.add(name);
	if (anchor && info.isFile() && /\.md$/i.test(name)) {
		if (!headings.has(name)) scan(name, true);
		if (!headings.get(name).has(anchor)) errors.push(`${prefix} missing heading: ${href}`);
	}
}

for (const file of [...docs, ...guides]) scan(file);
for (const reference of references) checkReference(reference);
if (!docs.includes(index)) {
	errors.push(`${index}:1: missing documentation index`);
} else {
	for (const file of docs) {
		if (!routed.has(file)) errors.push(`${index}:1: missing routing table entry for ${file}`);
	}
}

if (errors.length) {
	console.error(errors.join('\n'));
	process.exitCode = 1;
} else {
	console.log(
		`Checked ${docs.length} docs, ${guides.length} guides and ${references.length} local references.`,
	);
}
