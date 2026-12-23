import {randomUUID} from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

// The folder or file does not allow a replacement, e.g. a read-only folder or a file mounted into a container
const CANNOT_REPLACE = new Set(['EACCES', 'EPERM', 'EBUSY', 'EROFS']);

/**
 * Writes a file so that a crash leaves either the old or the new content, never an empty or partial file.
 *
 * Falls back to writing in place where replacing the file is not possible, or would break a hard link.
 */
export async function writeFileAtomic(filePath: string, content: string): Promise<void> {
	const stats = await fs.stat(filePath).catch(() => undefined);
	if (!stats?.isFile() || stats.nlink > 1) {
		await fs.writeFile(filePath, content, 'utf-8');
		return;
	}

	// Replacing a file only needs access to its folder, so check that the file itself may be changed
	await fs.access(filePath, fs.constants.W_OK);

	const target = await fs.realpath(filePath); // Keep symlinks
	const temp = path.join(path.dirname(target), `.${randomUUID()}.tmp`);
	try {
		await fs.writeFile(temp, content, {
			encoding: 'utf-8', flag: 'wx', mode: 0o600, flush: true,
		});
		await fs.chown(temp, stats.uid, stats.gid);
		await fs.chmod(temp, stats.mode);
		await fs.rename(temp, target);
	} catch (error) {
		await fs.rm(temp, {force: true});
		if (!CANNOT_REPLACE.has((error as NodeJS.ErrnoException).code ?? '')) {
			throw error;
		}

		await fs.writeFile(filePath, content, 'utf-8');
	}
}
