import {kakaoVorDerKasse} from '~/lib/kakao-set-zeile.server';
import {WEIHNACHTSSPECIAL, weihnachtsspecialZeitAktiv} from '~/lib/weihnachtsspecial';

/*
 * WEIHNACHTSSPECIAL IM WARENKORB, laden-eigen.
 *
 * „Jede Awake-Tüte 39 €, auch in den 2er/3er-Packs und gemischten Sets, Create
 * zum normalen Paketpreis" (Elina EL-20261219-5fdfd224, Christian 30.12.2026).
 * Den Preis entscheidet beim Kauf allein legeKakaoSetZeile
 * (kakao-set-zeile.server.js, K1, gleich in beiden Läden): cart.jsx,
 * cart.$lines.jsx und discount.$code.jsx reichen ihr die laufende Aktion durch.
 *
 * Hier liegt nur, was danach noch offen ist: Warenkörbe, die der Kunde vor dem
 * neuen Rechenweg oder vor dem Ende der Aktion zuletzt angefasst hat.
 * qiblanco.com ordnet sie am Kassenknopf (cart.attribution.jsx). In diesem Laden
 * führt der Knopf direkt zu Shopify, darum geschieht es beim Laden der Seite.
 */

// Älter als dieser Zeitpunkt: der Warenkorb kennt den Rechenweg noch nicht
// (4 Awake 213 statt 156 €). Jede Änderung setzt updatedAt neu, das Ordnen auch.
const RECHENWEG_SEIT = Date.parse('2026-12-30T02:57:00Z');

// So lange kann ein Warenkorb aus der Aktion noch offen sein (Shopify verwirft ihn nach 10 Tagen).
const NACHLAUF_MS = 14 * 24 * 60 * 60 * 1000;

function zuOrdnen(korb, aktion) {
  if (aktion) return Date.parse(korb.updatedAt) < RECHENWEG_SEIT;
  // Ohne die Aktion kostet 2 Awake + 2 Create geteilt 244 statt 213 €, 1 + 3 235 statt 213 €.
  return Date.now() <= Date.parse(WEIHNACHTSSPECIAL.ende) + NACHLAUF_MS;
}

// Je Warenkorb ordnet nur einer: Wurzel und /cart laden gleichzeitig. Dieser Laden ist EIN Node-Prozess.
const ordnet = new Map();

/**
 * Den Warenkorb lesen und, wenn er aus der Zeit davor stammt, zuerst ordnen.
 * Liegt die richtige Form, gibt es keine Abfrage und keine Änderung.
 */
export async function korbNachAktion({cart, storefront, env}) {
  const korb = await cart.get();
  const aktion = weihnachtsspecialZeitAktiv();
  if (!korb?.id || !zuOrdnen(korb, aktion)) return korb;
  let lauf = ordnet.get(korb.id);
  if (!lauf) {
    let geaendert = false;
    const merken = (tu) => (...a) => {
      geaendert = true;
      return tu(...a);
    };
    lauf = kakaoVorDerKasse({
      cart: {
        ...cart,
        addLines: merken(cart.addLines),
        updateLines: merken(cart.updateLines),
      },
      storefront,
      env,
      korb,
      aktion,
    })
      .catch((e) => console.warn(`[weihnachtsspecial-korb] ${e?.message || e}`))
      .then(() => geaendert)
      .finally(() => ordnet.delete(korb.id));
    ordnet.set(korb.id, lauf);
  }
  return (await lauf) ? cart.get() : korb;
}
