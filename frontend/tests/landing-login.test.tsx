import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { api } from '../src/services/api';
import { asUser, mkUser, renderAt } from './helpers';

vi.mock('recharts', async () => ({ ...(await import('./recharts-stub')) }));
vi.mock('../src/services/api', async (orig) => {
  const real = await orig<typeof import('../src/services/api')>();
  return { ...real, api: Object.fromEntries((Object.keys(real.api) as (keyof typeof real.api)[]).map((n) => [n, vi.fn(() => new Promise(() => {}))])) };
});

describe('Landing page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders headline and both CTAs pointing to /login when logged out, with only /auth/me called', async () => {
    asUser(api as unknown as Record<string, unknown>, null);
    renderAt('/', <App />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Trust every reading before it reaches the forecast/i);
    const dashboardLinks = screen.getAllByRole('link', { name: /open dashboard/i });
    expect(dashboardLinks[0]).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: /see how it works/i })).toHaveAttribute('href', '#how');
    expect(api.me).toHaveBeenCalledTimes(1);
  });

  it('redirects logged-in user at / to /dashboard', async () => {
    asUser(api as unknown as Record<string, unknown>, mkUser('ADMIN'));
    renderAt('/', <App />);
    await waitFor(() => expect(api.overview).toHaveBeenCalled());
  });
});

describe('Login page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    asUser(api as unknown as Record<string, unknown>, null);
  });

  it('toggles password visibility, disables submit until filled, shows server error, and navigates to /dashboard on success', async () => {
    const user = userEvent.setup();
    renderAt('/login', <App />);

    const email = screen.getByLabelText('Email');
    const password = screen.getByLabelText('Password');
    const submit = screen.getByRole('button', { name: /sign in/i });

    expect(submit).toBeDisabled();
    await user.type(email, 'admin@secure-heat.local');
    await user.type(password, 'secret123');
    expect(submit).toBeEnabled();

    expect(password).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: /show password/i }));
    expect(password).toHaveAttribute('type', 'text');

    vi.mocked(api.login).mockRejectedValueOnce(new Error('Invalid credentials'));
    await user.click(submit);
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid credentials');

    vi.mocked(api.login).mockResolvedValueOnce({ user: mkUser('ADMIN') });
    fireEvent.submit(submit.closest('form')!);
    await waitFor(() => expect(api.overview).toHaveBeenCalled());
  });
});
