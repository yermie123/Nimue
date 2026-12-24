import { createSignal, onMount, Show } from 'solid-js';
import { api, errorMessage } from '../lib/api';

interface Props {
  mode: 'login' | 'register';
}

export default function AuthPanel(props: Props) {
  const [email, setEmail] = createSignal('');
  const [password, setPassword] = createSignal('');
  const [confirm, setConfirm] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  onMount(async () => {
    try {
      await api('/auth/me');
      window.location.href = '/app';
    } catch {
      // not signed in
    }
  });

  async function submit(e: Event) {
    e.preventDefault();
    setError(null);
    if (props.mode === 'register' && password() !== confirm()) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (props.mode === 'login') {
        await api('/auth/login', {
          method: 'POST',
          body: { email: email(), password: password(), client: 'web' },
        });
      } else {
        await api('/auth/register', {
          method: 'POST',
          body: { email: email(), password: password(), timezone, client: 'web' },
        });
      }
      window.location.href = '/app';
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form class="auth-card" onSubmit={submit}>
      <div class="brand">
        <img class="brand__logo" src="/nimue-logo.svg" alt="" />
        <span class="brand__name">Nimue</span>
      </div>
      <h2>{props.mode === 'login' ? 'Welcome back' : 'Create your account'}</h2>
      <p class="muted">
        {props.mode === 'login'
          ? 'Sign in to manage tasks, Clarify and talks with Nimue.'
          : 'Your account is private; everything is scoped to you.'}
      </p>

      <label class="field">
        <span>Email</span>
        <input
          class="input"
          type="email"
          autocomplete="email"
          required
          value={email()}
          onInput={(e) => setEmail(e.currentTarget.value)}
          placeholder="you@example.com"
        />
      </label>

      <label class="field">
        <span>Password</span>
        <input
          class="input"
          type="password"
          autocomplete={props.mode === 'login' ? 'current-password' : 'new-password'}
          required
          minLength={props.mode === 'register' ? 8 : 1}
          value={password()}
          onInput={(e) => setPassword(e.currentTarget.value)}
          placeholder={props.mode === 'register' ? 'At least 8 characters' : '••••••••'}
        />
      </label>

      <Show when={props.mode === 'register'}>
        <label class="field">
          <span>Confirm password</span>
          <input
            class="input"
            type="password"
            autocomplete="new-password"
            required
            minLength={8}
            value={confirm()}
            onInput={(e) => setConfirm(e.currentTarget.value)}
            placeholder="Repeat your password"
          />
        </label>
      </Show>

      <Show when={error()}>
        <div class="error">{error()}</div>
      </Show>

      <button class="button button--primary button--block" type="submit" disabled={busy()}>
        <Show when={busy()}>
          <span class="spinner" />
        </Show>
        {props.mode === 'login' ? 'Sign in' : 'Create account'}
      </button>

      <div class="auth-card__footer">
        <Show
          when={props.mode === 'login'}
          fallback={
            <>
              Already have an account? <a href="/login">Sign in</a>
            </>
          }
        >
          <>
            New here? <a href="/register">Create an account</a>
          </>
        </Show>
      </div>
    </form>
  );
}
