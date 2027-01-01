import {kakaoVorDerKasse} from '~/lib/kakao-set-zeile.server';

/*
 * WARENKÖRBE AUS DEM WEIHNACHTSSPECIAL, laden-eigen, bis 15.01.2027.
 *
 * Bis 31.12.2026 kostete jede Awake-Tüte 39 €, gemischte Sets lagen deshalb
 * geteilt im Warenkorb. Ohne die Aktion kostet diese Form mehr als das Set
 * (2 Awake + 2 Create 244 statt 213 €, 1 + 3 235 statt 213 €). Wer seinen Korb
 * vorher gefüllt hat, bekommt ihn beim Laden der Seite wieder als Set.
 * qiblanco.com tut das am Kassenknopf (cart.attribution.jsx); in diesem Laden
 * führt der Knopf direkt zu Shopify.
 *
 * Nach dem Nachlauf ist die Datei wirkungslos und kann samt ihren Aufrufen in
 * root.jsx und routes/cart.jsx weg.
 */

const AKTION_ENDE = Date.parse('2027-01-01T00:00:00+01:00');

// So lange kann ein Warenkorb aus der Aktion noch offen sein (Shopify verwirft ihn nach 10 Tagen).
const NACHLAUF_MS = 14 * 24 * 60 * 60 * 1000;

// Je Warenkorb ordnet nur einer: Wurzel und /cart laden gleichzeitig. Dieser Laden ist EIN Node-Prozess.
const ordnet = new Map();

/**
 * Den Warenkorb lesen und, wenn er aus der Zeit davor stammt, zuerst ordnen.
 * Liegt die richtige Form, gibt es keine Abfrage und keine Änderung.
 */
export async function korbNachAktion({cart, storefront, env}) {
  const korb = await cart.get();
  if (!korb?.id || Date.now() > AKTION_ENDE + NACHLAUF_MS) return korb;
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
      aktion: false,
    })
      .catch((e) => console.warn(`[weihnachtsspecial-korb] ${e?.message || e}`))
      .then(() => geaendert)
      .finally(() => ordnet.delete(korb.id));
    ordnet.set(korb.id, lauf);
  }
  return (await lauf) ? cart.get() : korb;
}
