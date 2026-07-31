import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Scratch directory for one job.
 *
 * The pipeline writes a lot of intermediate audio. `Workspace` guarantees it is
 * all removed on BOTH success and failure — including cancellation — because a
 * worker that leaks temp files fills its disk within a day.
 */
export class Workspace {
  readonly root: string;
  private disposed = false;

  private constructor(root: string) {
    this.root = root;
  }

  static async create(prefix = 'filmo-job-'): Promise<Workspace> {
    const root = await mkdtemp(path.join(tmpdir(), prefix));
    return new Workspace(root);
  }

  /** Absolute path inside the workspace. Never accepts an absolute input. */
  file(...segments: string[]): string {
    const joined = path.join(this.root, ...segments);
    if (!path.resolve(joined).startsWith(path.resolve(this.root))) {
      throw new Error('Workspace path escape attempt');
    }
    return joined;
  }

  async dir(...segments: string[]): Promise<string> {
    const target = this.file(...segments);
    await mkdir(target, { recursive: true });
    return target;
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await rm(this.root, { recursive: true, force: true }).catch(() => {
      // Best effort — a locked file on Windows must not fail the job.
    });
  }
}

/**
 * Run `fn` with a workspace that is always cleaned up.
 * This is the only supported way to get one.
 */
export async function withWorkspace<T>(fn: (workspace: Workspace) => Promise<T>): Promise<T> {
  const workspace = await Workspace.create();
  try {
    return await fn(workspace);
  } finally {
    await workspace.dispose();
  }
}
