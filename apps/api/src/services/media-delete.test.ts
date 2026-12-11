import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as tigrisModule from '../lib/tigris';
import { deleteWorkspaceMedia } from './media';
import { TEST_ENV } from '../test/helpers';

describe('deleteWorkspaceMedia reservation lifecycle', () => {
  afterEach(() => mock.restore());

  it('keeps quota reservation on storage failure and completes deletion on retry', async () => {
    let status = 'pending';
    let exists = true;
    const db = {
      from: () => {
        let operation: 'select' | 'update' | 'delete' = 'select';
        const builder: any = {};
        for (const method of ['eq', 'in']) builder[method] = mock(() => builder);
        builder.select = mock(() => { if (operation !== 'select') return builder; operation = 'select'; return builder; });
        builder.update = mock((patch: { status: string }) => { operation = 'update'; status = patch.status; return builder; });
        builder.delete = mock(() => { operation = 'delete'; return builder; });
        builder.maybeSingle = mock(async () => {
          if (!exists) return { data: null, error: null };
          if (operation === 'select') return { data: { id: 'media-1', object_key: 'synthetic/orphan.png', status }, error: null };
          if (operation === 'delete') { exists = false; return { data: { id: 'media-1' }, error: null }; }
          return { data: { id: 'media-1', object_key: 'synthetic/orphan.png' }, error: null };
        });
        return builder;
      },
    };
    const storageDelete = spyOn(tigrisModule, 'deleteTigrisObject');
    storageDelete.mockRejectedValueOnce(new Error('local storage unavailable'));

    const failed = await deleteWorkspaceMedia({ db, env: TEST_ENV, workspaceId: 'workspace-1', mediaId: 'media-1' });

    expect(failed).toMatchObject({ ok: false, status: 502 });
    expect(exists).toBe(true);
    expect(status).toBe('deleting');

    storageDelete.mockResolvedValue(undefined);
    const retried = await deleteWorkspaceMedia({ db, env: TEST_ENV, workspaceId: 'workspace-1', mediaId: 'media-1' });

    expect(retried).toEqual({ ok: true, id: 'media-1' });
    expect(storageDelete).toHaveBeenCalledTimes(2);
    expect(exists).toBe(false);
  });
});
