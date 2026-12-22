// =====================================================================
// Gita Nitya — Google Identity Services (OAuth 2.0 / One Tap) Helper
// Supports Vercel env config (/api/config) + local Client ID override
// =====================================================================

const USER_KEY = 'gita_nitya_google_user_v1';
const CLIENT_ID_OVERRIDE_KEY = 'gita_nitya_google_client_id_v1';

let gsiLoadPromise = null;
let resolvedClientId = '';

export function getSavedUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveUser(user) {
  try {
    if (user) {
      localStorage.setItem(USER_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(USER_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getClientIdOverride() {
  try {
    return localStorage.getItem(CLIENT_ID_OVERRIDE_KEY) || '';
  } catch {
    return '';
  }
}

export function setClientIdOverride(clientId) {
  try {
    const clean = (clientId || '').trim();
    if (clean) {
      localStorage.setItem(CLIENT_ID_OVERRIDE_KEY, clean);
    } else {
      localStorage.removeItem(CLIENT_ID_OVERRIDE_KEY);
    }
    resolvedClientId = clean;
  } catch {
    // Ignore storage errors
  }
}

export function getResolvedClientId() {
  return resolvedClientId;
}

/**
 * Fetch public runtime Google Client ID from Vercel /api/config
 * (falls back gracefully to saved local override when running locally).
 */
export async function loadAuthConfig() {
  const metaEl = document.querySelector('meta[name="google-client-id"]');
  const metaId = metaEl?.getAttribute('content')?.trim() || '';
  const overrideId = getClientIdOverride().trim();

  if (overrideId) {
    resolvedClientId = overrideId;
    return resolvedClientId;
  }
  if (metaId) {
    resolvedClientId = metaId;
    return resolvedClientId;
  }

  try {
    const resp = await fetch('/api/config', { cache: 'no-store' });
    if (resp.ok) {
      const data = await resp.json();
      if (data && typeof data.googleClientId === 'string' && data.googleClientId.trim()) {
        resolvedClientId = data.googleClientId.trim();
        return resolvedClientId;
      }
    }
  } catch {
    // Static local server without /api/config — ignore gracefully
  }

  resolvedClientId = '';
  return '';
}

function decodeJwtPayload(token) {
  const part = token.split('.')[1];
  if (!part) throw new Error('Invalid JWT credential');
  const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function loadGsiScript() {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (gsiLoadPromise) return gsiLoadPromise;

  gsiLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gsiLoadPromise = null;
      reject(new Error('Could not load Google Sign-In script'));
    };
    document.head.appendChild(script);
  });

  return gsiLoadPromise;
}

export async function initializeGoogleSignIn({ clientId, onSignIn, buttonContainer }) {
  const cid = (clientId || resolvedClientId || '').trim();
  if (!cid) return { configured: false };

  await loadGsiScript();
  if (!window.google?.accounts?.id) {
    throw new Error('Google Identity Services unavailable');
  }

  window.google.accounts.id.initialize({
    client_id: cid,
    callback: (response) => {
      if (!response?.credential) return;
      try {
        const claims = decodeJwtPayload(response.credential);
        const user = {
          sub: claims.sub,
          email: claims.email || '',
          name: claims.name || claims.given_name || 'Seeker',
          givenName: claims.given_name || claims.name || 'Seeker',
          picture: claims.picture || '',
        };
        saveUser(user);
        if (onSignIn) onSignIn(user);
      } catch (err) {
        console.error('Failed to parse Google credential:', err);
      }
    },
    auto_select: false,
    cancel_on_tap_outside: true,
  });

  if (buttonContainer) {
    buttonContainer.innerHTML = '';
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    window.google.accounts.id.renderButton(buttonContainer, {
      theme: isDark ? 'filled_black' : 'outline',
      size: 'large',
      shape: 'pill',
      text: 'continue_with',
      width: Math.min(300, Math.max(220, buttonContainer.clientWidth || 260)),
    });
  }

  return { configured: true };
}

export function signOutGoogle() {
  const user = getSavedUser();
  saveUser(null);
  if (window.google?.accounts?.id) {
    try {
      window.google.accounts.id.disableAutoSelect();
      if (user?.email) {
        window.google.accounts.id.revoke(user.email, () => {});
      }
    } catch {
      // Ignore revoke errors
    }
  }
}
