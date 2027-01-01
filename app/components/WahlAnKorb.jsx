import {useEffect, useRef, useState} from 'react';
import {useFetchers} from 'react-router';
import {buildAttributionCartAttributes} from '~/lib/checkout-tracking';
import {cookieAusHeader, leseEinwilligung} from '~/lib/einwilligung-schalter';

/** Was eine Zustimmung jetzt an den Korb brächte (dieselbe Funktion wie am Server). */
function merkmale() {
  return JSON.stringify(
    buildAttributionCartAttributes({cookieHeader: document.cookie}),
  );
}

let vorige = Promise.resolve();

/**
 * Niemand wartet darauf, Fehler bleiben still; keepalive, damit der Weg zur Kasse
 * es nicht abbricht. Immer eine Meldung nach der anderen: überholten sie sich,
 * schriebe die ältere ihren alten Stand über den neuen.
 */
function schreibe() {
  vorige = vorige
    .then(() =>
      fetch('/cart/einwilligung', {
        method: 'POST',
        keepalive: true,
        signal: AbortSignal.timeout?.(8000), // fehlt in alten Safaris
      }),
    )
    .catch(() => {});
}

/**
 * Ein Widerruf lädt die Seite neu. Lief da noch eine Korb-Aktion mit dem alten
 * Ja, schriebe sie es nach dem Nein an den Korb: ein frisches Nein sendet die
 * neue Seite deshalb noch einmal.
 */
function frischesNein() {
  const wahl = leseEinwilligung(cookieAusHeader(document.cookie));
  return !!wahl && !wahl.marketing && Date.now() - wahl.utc < 30000;
}

/**
 * Meldet jede NEUE Wahl im Einwilligungshinweis an den bestehenden Korb
 * (Route cart.einwilligung.jsx, dort steht das Warum). Rendert nichts, ändert
 * am Hinweis nichts: er meldet jeden Stand ohnehin als `qb:einwilligung`.
 *
 * `bekannt` ist die Kennung der Wahl, die der Server beim Laden schon im Cookie
 * sah. Nur eine andere wird gesendet, ein Wiederbesuch also nie (außer frischesNein).
 *
 * @param {{bekannt?: string}}
 */
export function WahlAnKorb({bekannt = ''}) {
  const letzte = useRef(bekannt);
  // Eine laufende Korb-Aktion trägt noch das alte Cookie und schriebe den alten
  // Stand über die Wahl: dann nach ihrem Ende noch einmal.
  const korbLaeuft = useFetchers().some(
    (f) => f.state === 'submitting' && f.formAction?.startsWith('/cart'),
  );
  const laeuft = useRef(korbLaeuft);
  laeuft.current = korbLaeuft;
  const [nachholen, setNachholen] = useState(false);

  useEffect(() => {
    let uhren = [];
    function nimm(stand) {
      if (!stand?.hasResponse || stand.implizit) return;
      if (stand.stamp === letzte.current) return;
      letzte.current = stand.stamp;
      uhren.forEach(clearTimeout);
      schreibe();
      if (laeuft.current) setNachholen(true);
      if (!stand.marketing) {
        // Ein früheres Ja, das noch unterwegs ist, darf nicht das letzte Wort haben.
        uhren = [1500, 3000, 5000].map((ms) => setTimeout(schreibe, ms));
        return;
      }
      // `_qpx_anon` und `_fbp` setzen die Skripte erst nach der Zustimmung.
      let zuletzt = merkmale();
      uhren = [400, 1500, 5000, 12000].map((ms) =>
        setTimeout(() => {
          const jetzt = merkmale();
          if (jetzt === zuletzt) return;
          zuletzt = jetzt;
          schreibe();
        }, ms),
      );
    }
    const hoere = (ereignis) => nimm(ereignis.detail);
    document.addEventListener('qb:einwilligung', hoere);
    if (frischesNein()) letzte.current = '';
    // Eine Wahl vor der Hydration ist schon gefallen.
    nimm(window.qbEinwilligung?.stand?.());
    return () => {
      document.removeEventListener('qb:einwilligung', hoere);
      uhren.forEach(clearTimeout);
    };
  }, []);

  useEffect(() => {
    if (!nachholen || korbLaeuft) return;
    setNachholen(false);
    schreibe();
  }, [nachholen, korbLaeuft]);

  return null;
}
