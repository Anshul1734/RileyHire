import { Inject, Injectable } from '@nestjs/common';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';

/**
 * Stores uploaded documents on a local volume, one directory per user so a
 * delete-my-data request can remove everything at once. Swap for S3 behind the
 * same three methods when deploying to a platform without persistent disks.
 */
@Injectable()
export class FileStorageService {
  private readonly root: string;

  constructor(@Inject(ENV) env: Env) {
    this.root = resolve(env.UPLOAD_DIR);
  }

  keyFor(userId: string, documentId: string, extension: string): string {
    const ext = extension.replace(/[^a-z0-9.]/gi, '').slice(0, 8);
    return `${userId}/${documentId}${ext}`;
  }

  async put(key: string, data: Buffer | string): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
  }

  async get(key: string): Promise<Buffer> {
    return readFile(this.pathFor(key));
  }

  async deleteUser(userId: string): Promise<void> {
    await rm(this.pathFor(`${userId}/`), { recursive: true, force: true });
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }

  /** Rejects keys that would escape the storage root. */
  private pathFor(key: string): string {
    const path = resolve(join(this.root, key));
    if (path !== this.root && !path.startsWith(this.root + sep)) throw new Error('Invalid storage key');
    return path;
  }
}
