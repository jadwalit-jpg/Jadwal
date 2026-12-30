/**
 * "Account data & deletion" at the end of /profile, on a phone and in Arabic.
 *
 * The block and its confirmation dialog were English on the Arabic page, the
 * two rows were pinned to the left (`text-left`) away from their icons, the
 * dialog's close button was 24 px, and a dialog taller than the screen (phone
 * on its side, keyboard open) could not be scrolled to its buttons.
 *
 * Uses the app's real English and Arabic strings, so a test fails when a key
 * is missing from a locale file.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/lib/i18n';

const logout = jest.fn();
jest.mock('@/context/auth-context', () => ({ useAuth: () => ({ logout }) })); // signed in
const toast = jest.fn();
jest.mock('@/components/toast', () => ({ useToast: () => ({ toast }) })); // no toast host
const api = { get: jest.fn(), delete: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api })); // no network

import { AccountDataControls } from '@/components/account-data-controls';

async function useArabic() {
  await act(async () => {
    await i18n.changeLanguage('ar');
  });
}

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en');
  });
});

describe('the two rows', () => {
  it('read as before in English', () => {
    render(<AccountDataControls />);

    expect(screen.getByRole('heading', { name: 'Account data & deletion' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download my data/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Delete my account/ })).toBeInTheDocument();
  });

  it('are in Arabic and start at the icon side', async () => {
    await useArabic();
    render(<AccountDataControls />);

    expect(screen.getByRole('heading', { name: 'بيانات الحساب وحذفه' })).toBeInTheDocument();
    for (const name of [/تحميل بياناتي/, /حذف حسابي/]) {
      const row = screen.getByRole('button', { name });
      expect(row).toHaveClass('text-start');
      expect(row).not.toHaveClass('text-left');
    }
  });
});

describe('the delete dialog', () => {
  it('is in Arabic, with the word to type left to right', async () => {
    await useArabic();
    render(<AccountDataControls />);
    fireEvent.click(screen.getByRole('button', { name: /حذف حسابي/ }));

    const dialog = screen.getByRole('dialog', { name: 'هل تريد حذف حسابك؟' });
    expect(dialog).toBeInTheDocument();
    const field = screen.getByLabelText('اكتب DELETE للتأكيد');
    expect(field).toHaveAttribute('dir', 'ltr');
    expect(screen.getByRole('button', { name: 'إلغاء' })).toBeInTheDocument();

    // Still locked until the exact word is typed.
    const confirm = screen.getByRole('button', { name: 'حذف نهائي' });
    expect(confirm).toBeDisabled();
    fireEvent.change(field, { target: { value: 'delete' } });
    expect(confirm).toBeEnabled();
  });

  it('can be scrolled and has 44px buttons on a phone', () => {
    render(<AccountDataControls />);
    fireEvent.click(screen.getByRole('button', { name: /Delete my account/ }));

    const dialog = screen.getByRole('dialog', { name: 'Delete your account?' });
    // Scrolls when taller than the screen; the card centres itself when it fits.
    expect(dialog).toHaveClass('overflow-y-auto', 'items-start');
    expect(dialog.firstElementChild).toHaveClass('my-auto');

    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('max-sm:size-11');
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('max-sm:min-h-11');
    expect(screen.getByRole('button', { name: 'Delete permanently' })).toHaveClass('max-sm:min-h-11');
  });

  it('closes and forgets what was typed', () => {
    render(<AccountDataControls />);
    fireEvent.click(screen.getByRole('button', { name: /Delete my account/ }));
    fireEvent.change(screen.getByLabelText('Type DELETE to confirm'), { target: { value: 'DELETE' } });

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Delete my account/ }));
    expect(screen.getByLabelText('Type DELETE to confirm')).toHaveValue('');
    expect(api.delete).not.toHaveBeenCalled();
  });
});
