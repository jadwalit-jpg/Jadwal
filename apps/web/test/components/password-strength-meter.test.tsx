/**
 * The strength library (zxcvbn) writes its tips in English only. On an Arabic
 * page the meter shows the translated strength word and the translated "use a
 * stronger password" line, and leaves the English tip out. English pages are
 * unchanged.
 */
import { render, screen } from '@testing-library/react';
import i18n from '@/lib/i18n';
import * as passwordStrength from '@/lib/password-strength';
import PasswordStrengthMeter from '@/components/password-strength-meter';

const TIP = 'This is a top-10 common password';

beforeEach(() => {
  jest.spyOn(passwordStrength, 'evaluatePassword').mockResolvedValue({ // no zxcvbn download in the test
    score: 0,
    ok: false,
    warning: TIP,
    suggestions: ['Add another word or two. Uncommon words are better.'],
  });
});

afterEach(async () => {
  jest.restoreAllMocks(); // back to the real evaluatePassword
  await i18n.changeLanguage('en');
});

describe('<PasswordStrengthMeter />', () => {
  it('English: shows the strength word, the hint and the library tip', async () => {
    render(<PasswordStrengthMeter password="password" />);

    expect(await screen.findByText('Very weak')).toBeInTheDocument();
    expect(screen.getByText('Use a stronger password')).toBeInTheDocument();
    expect(screen.getByText(TIP)).toBeInTheDocument();
  });

  it('Arabic: shows the Arabic strength word and hint, and no English tip', async () => {
    await i18n.changeLanguage('ar');
    render(<PasswordStrengthMeter password="password" />);

    expect(await screen.findByText('ضعيفة جداً')).toBeInTheDocument();
    expect(screen.getByText('استخدم كلمة مرور أقوى')).toBeInTheDocument();
    expect(screen.queryByText(TIP)).not.toBeInTheDocument();
    expect(screen.queryByText(/[A-Za-z]{3,}/)).not.toBeInTheDocument();
  });
});
