import { useEffect, useState } from 'react';

const CHECK_INTERVAL_MS = 10 * 60 * 1000;

export function isNewVersion(remote, current) {
  return typeof remote === 'string' && remote.trim() !== '' && remote !== current;
}

export function useAppUpdate(options = {}) {
  const prod = options.prod ?? (typeof import.meta.env !== 'undefined' ? Boolean(import.meta.env.PROD) : Boolean(globalThis.__APP_PROD__ ?? true));
  const current = options.current ?? (typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '');
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const [hasUpdate, setHasUpdate] = useState(false);

  useEffect(() => {
    if (!prod) return undefined;
    let active = true;
    const check = async () => {
      try {
        const res = await fetchImpl('/version.json', { cache: 'no-store' });
        if (!res.ok) throw new Error(`version_fetch_${res.status}`);
        const data = await res.json();
        if (active && isNewVersion(data?.version, current)) {
          setHasUpdate(true);
        }
      } catch (err) {
        console.error(err);
      }
    };
    void check();
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void check();
      }
    };
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    const timer = setInterval(() => {
      void check();
    }, CHECK_INTERVAL_MS);
    return () => {
      active = false;
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      clearInterval(timer);
    };
  }, [prod, current, fetchImpl]);

  return hasUpdate;
}

export async function applyUpdate() {
  try {
    try {
      const registration = await globalThis.navigator?.serviceWorker?.getRegistration?.();
      await registration?.update?.();
    } catch (err) {
      console.error(err);
    }
    globalThis.location?.reload?.();
  } catch (err) {
    console.error(err);
  }
}
