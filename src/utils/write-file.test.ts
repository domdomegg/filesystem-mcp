import {
	afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {writeFileAtomic} from './write-file.js';

vi.mock('node:fs/promises', async (importOriginal) => {
	const original = await importOriginal<typeof fs>();
	return {...original, rename: vi.fn(original.rename)};
});

const failRename = (code: string) => {
	vi.mocked(fs.rename).mockRejectedValueOnce(Object.assign(new Error(code), {code}));
};

describe('writeFileAtomic', () => {
	let dir: string;
	let file: string;

	beforeEach(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'write-file-test-'));
		file = path.join(dir, 'file.txt');
		await fs.writeFile(file, 'old');
	});

	afterEach(async () => {
		await fs.rm(dir, {recursive: true});
	});

	test('replaces the content and leaves nothing else behind', async () => {
		await writeFileAtomic(file, 'new');

		expect(await fs.readFile(file, 'utf-8')).toBe('new');
		expect(await fs.readdir(dir)).toEqual(['file.txt']);
	});

	test('creates a new file', async () => {
		await writeFileAtomic(path.join(dir, 'other.txt'), 'new');

		expect(await fs.readFile(path.join(dir, 'other.txt'), 'utf-8')).toBe('new');
	});

	test('keeps the old content if the write cannot be completed', async () => {
		failRename('ENOSPC');

		await expect(writeFileAtomic(file, 'new')).rejects.toThrow('ENOSPC');
		expect(await fs.readFile(file, 'utf-8')).toBe('old');
		expect(await fs.readdir(dir)).toEqual(['file.txt']);
	});

	test('writes in place if the file cannot be replaced', async () => {
		failRename('EBUSY');

		await writeFileAtomic(file, 'new');

		expect(await fs.readFile(file, 'utf-8')).toBe('new');
		expect(await fs.readdir(dir)).toEqual(['file.txt']);
	});

	test.skipIf(process.platform === 'win32')('keeps permissions, symlinks and hard links', async () => {
		await fs.chmod(file, 0o754);
		await fs.symlink(file, path.join(dir, 'symlink'));
		await writeFileAtomic(path.join(dir, 'symlink'), 'through symlink');

		expect((await fs.lstat(path.join(dir, 'symlink'))).isSymbolicLink()).toBe(true);
		expect(await fs.readFile(file, 'utf-8')).toBe('through symlink');
		expect((await fs.stat(file)).mode.toString(8)).toBe('100754');

		await fs.link(file, path.join(dir, 'hardlink'));
		await writeFileAtomic(file, 'through hard link');

		expect(await fs.readFile(path.join(dir, 'hardlink'), 'utf-8')).toBe('through hard link');
	});

	test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('does not change a read-only file', async () => {
		await fs.chmod(file, 0o444);

		await expect(writeFileAtomic(file, 'new')).rejects.toThrow('EACCES');
		expect(await fs.readFile(file, 'utf-8')).toBe('old');
	});
});
