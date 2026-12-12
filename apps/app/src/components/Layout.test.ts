import { describe, expect, it } from 'bun:test';
import { formatShellIdentity, mobileMoreNav, mobilePrimaryNav, publishingNav } from './navigation';

describe('dashboard navigation', () => {
  it('includes bulk import as a first-class publishing destination', () => {
    expect(publishingNav.some((item) => item.href === '/bulk')).toBe(true);
  });

  it('splits mobile navigation into primary tabs and overflow sheet items', () => {
    expect(mobilePrimaryNav.map((i) => i.href)).toEqual(['/', '/calendar', '/analytics']);
    expect(mobileMoreNav.map((i) => i.href)).toEqual(['/bulk', '/media', '/accounts', '/settings']);
  });

  it('formats shell workspace and user identity with safe fallbacks', () => {
    expect(formatShellIdentity(undefined)).toEqual({
      workspaceName: 'Workspace',
      roleLabel: 'Member',
      timezone: 'Asia/Jakarta',
      userName: 'Pengguna',
      userEmail: '',
    });

    expect(formatShellIdentity({
      profile: {
        id: 'u1',
        email: 'rina@jadwaloka.id',
        full_name: 'Rina Kusuma',
        role: 'user',
        timezone: 'Asia/Makassar',
        created_at: '',
        updated_at: '',
      },
      workspace: {
        id: 'w1',
        name: 'Jadwaloka Studio',
        role: 'admin',
      },
    })).toEqual({
      workspaceName: 'Jadwaloka Studio',
      roleLabel: 'Admin',
      timezone: 'Asia/Makassar',
      userName: 'Rina Kusuma',
      userEmail: 'rina@jadwaloka.id',
    });
  });
});
