import { useEffect, useRef, useState } from 'react';

// Cloudflare Turnstile widget: https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

let loading;
const loadScript = () => {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => resolve(window.turnstile);
    script.onerror = () => {
      loading = undefined;
      script.remove();
      reject(new Error('captcha script not loaded'));
    };
    document.head.append(script);
  });
  return loading;
};

/** onToken(token | null). A token works once: change `round` to get a new one. */
export function Captcha({ siteKey, round, onToken }) {
  const boxRef = useRef(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let id;
    let gone = false;
    setFailed(false);
    onToken(null);
    loadScript()
      .then((turnstile) => {
        if (gone) return;
        id = turnstile.render(boxRef.current, {
          sitekey: siteKey,
          language: 'he',
          size: 'flexible',
          callback: (token) => {
            setFailed(false);
            onToken(token);
          },
          'expired-callback': () => onToken(null),
          'error-callback': () => {
            onToken(null);
            setFailed(true);
            return true; // handled here
          },
        });
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      if (id !== undefined) window.turnstile.remove(id);
    };
  }, [siteKey, round, onToken]);

  return (
    <div>
      <div ref={boxRef} className="captcha" />
      {failed && (
        <p className="msg" role="alert">
          בדיקת האבטחה לא נטענה. ייתכן שהיא חסומה ברשת שלך. נא לרענן את העמוד או לנסות מרשת אחרת.
        </p>
      )}
    </div>
  );
}
