import { describe, it, expect, vi, beforeEach } from 'vitest';
import { updateSlotAccountPassword } from '../lib/authManager';

// Mock getSupabaseClient
vi.mock('../lib/supabase', () => ({
  getSupabaseClient: vi.fn((slot: string) => ({
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { email: `${slot}@example.com` } },
        error: null,
      }),
      signInWithPassword: vi.fn().mockImplementation(({ password }) => {
        if (password === 'correct-current') {
          return Promise.resolve({ data: { user: { id: '123' } }, error: null });
        }
        return Promise.resolve({ data: { user: null }, error: { message: 'Invalid password' } });
      }),
      updateUser: vi.fn().mockImplementation(({ password }) => {
        if (password.length >= 6) {
          return Promise.resolve({ data: { user: { id: '123' } }, error: null });
        }
        return Promise.resolve({ data: { user: null }, error: { message: 'Password too weak' } });
      }),
    },
  })),
  isSupabaseConfigured: vi.fn().mockReturnValue(true),
}));

describe('Password Change Logic', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('updates password successfully when current password is correct and new password is valid', async () => {
    await expect(
      updateSlotAccountPassword('athlete', 'correct-current', 'new-secure-password')
    ).resolves.toBeUndefined();
  });

  it('throws error when current password is incorrect', async () => {
    await expect(
      updateSlotAccountPassword('athlete', 'wrong-current', 'new-secure-password')
    ).rejects.toThrow('現在のパスワードが正しくありません。');
  });
});
