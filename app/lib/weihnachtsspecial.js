import {anzeigeSatz, formatPreis, kassenAnzeige} from './markt-pricing.js';
import {cacaoPricing, PACKUNG_GRAMM} from './cacao-pricing.js';
import {vorteilText} from '../components/reusables/preis-schild-regel.js';

/**
 * WEIHNACHTSSPECIAL CRYSTAL CACAO® AWAKE — laden-eigen, zeitgesteuert.
 *
 * Auftrag Elina EL-20261219-76c5f2de (20.12.2026), Laufzeit ersetzt durch
 * EL-20261220-ca90b07b (Christian bestaetigt): Anzeige UEBERALL bis
 * einschliesslich 31.12.2026, danach automatisch der Stand von vorher.
 *
 * WARUM EIN ZEITFENSTER IM CODE UND KEIN ZWEITER DEPLOY: die Seiten sind nicht
 * zwischengespeichert (oxygen-full-page-cache: uncacheable, Node-Laden rendert
 * je Anfrage). Ab `ende` liefert `weihnachtsspecial()` null, und jede
 * Anzeige faellt in genau den Zweig zurueck, der vor dem Special lief —
 * "exakt wie vorher", ohne dass jemand am 01.01. etwas tun muss.
 *
 * Der Preis ist NICHT erfunden: der Warenkorb zieht per automatischem
 * Shopify-Rabatt 2586698219788 je Awake-Tuete 37 € ab. Angezeigt wird also
 * der Einzelpreis der Tuete (cacaoPricing, Menge 1) minus diese 37 € —
 * in DE 76 € - 37 € = 39 €.
 *
 * INTERNATIONALE MAERKTE (Elina EL-20261220-10ceeacf, 20.12.2026): ausserhalb
 * des EUR-Markts (USD, CHF, GBP, SEK, PLN, THB ...) zieht ein EIGENER
 * automatischer Shopify-Rabatt ab ("Christmas Special Crystal Cacao® Awake –
 * $49 per bag (international)", gemessen in der Kasse aus Brasilien: 99 $ ->
 * 49 $ je Tuete). Sein Betrag wird je Waehrung per Kurs umgerechnet und ist
 * ueber unseren Admin-Zugang nicht lesbar. Darum wird hier NICHTS gerechnet
 * oder getippt: `ladeWeihnachtsKasse()` legt im root-Loader einen Warenkorb
 * mit EINER Awake-Tuete im Markt des Besuchers an und liest den Zeilenbetrag
 * (Seite = Kasse, wie ladeStaffelKasse). Nur wenn die Kasse dort wirklich
 * weniger verlangt als den Listenpreis, zeigt die Seite das Special. Fehlt
 * der Betrag (Frist, Fehler), bleibt im Ausland der Stand vorher.
 *
 * Rueckweg sofort: `ende` auf ein vergangenes Datum setzen (oder AUS = true),
 * committen, bin/bau-nachzieher --jetzt.
 */
export const WEIHNACHTSSPECIAL = {
  AUS: false,
  handle: 'crystal-cacao-awake',
  beginn: '2026-12-19T00:00:00+01:00',
  // exklusiv: letzter Tag mit Special ist der 31.12.2026 (Berlin)
  ende: '2027-01-01T00:00:00+01:00',
  nachlassJeTuete: 37,
  waehrung: 'EUR',
  schild: 'Weihnachtsspecial',
  knopfFarbe: '#B92200',
};

export function weihnachtsspecialZeitAktiv(jetzt = Date.now()) {
  const w = WEIHNACHTSSPECIAL;
  if (w.AUS) return false;
  return jetzt >= Date.parse(w.beginn) && jetzt < Date.parse(w.ende);
}

/**
 * Liefert die Anzeige-Werte des Specials fuer dieses Produkt — oder null
 * (anderes Produkt, ausserhalb der Laufzeit, im Ausland ohne Kassenbetrag).
 * null heisst: der Aufrufer zeigt unveraendert seinen bisherigen Stand.
 *
 * @param {string} handle
 * @param {object} selectedVariant Variante mit price {amount, currencyCode}
 * @param {string} land Markt-Land (useMarktLand)
 * @param {{waehrung: string, land: string, zeileNetto: number}|null} [kasse]
 *   Kassenbetrag EINER Tuete im Markt des Besuchers (useWeihnachtsKasse);
 *   nur ausserhalb des EUR-Markts gebraucht
 * @param {number} [jetzt]
 */
export function weihnachtsspecial(handle, selectedVariant, land, kasse = null, jetzt = Date.now()) {
  const w = WEIHNACHTSSPECIAL;
  if (handle !== w.handle || !weihnachtsspecialZeitAktiv(jetzt)) return null;
  const einzel = cacaoPricing('1', selectedVariant, handle, land, null);
  if (!Number.isFinite(einzel.priceNum)) return null;
  const waehrung = einzel.waehrung;
  let preisNum;
  if (waehrung === w.waehrung) {
    preisNum = Math.round((einzel.priceNum - w.nachlassJeTuete) * 100) / 100;
  } else {
    // Ausland: nur mit dem Kassenbetrag dieses Markts (siehe Kopf).
    if (!kasse || kasse.waehrung !== waehrung || !Number.isFinite(kasse.zeileNetto)) {
      return null;
    }
    const satz = anzeigeSatz(handle, waehrung, land);
    preisNum = kassenAnzeige(kasse.zeileNetto * (1 + satz), land);
    // Kein Nachlass in der Kasse = kein Special auf der Seite.
    if (!(preisNum < einzel.priceNum - 0.005)) return null;
  }
  if (!(preisNum > 0)) return null;
  const preis = formatPreis(preisNum, waehrung);
  const je100 = formatPreis(
    Math.round((preisNum / (PACKUNG_GRAMM / 100)) * 100) / 100,
    waehrung,
  );
  return {
    preis,
    preisNum,
    waehrung,
    vorher: einzel.price,
    vorherNum: einzel.priceNum,
    vorteil: vorteilText(preisNum, einzel.priceNum, waehrung),
    per100g: je100 ? `${je100} / 100 g` : null,
    schild: w.schild,
    knopfText: `${preis} ${w.schild}`,
  };
}

/*
 * KASSENBETRAG EINER AWAKE-TUETE IM AUSLAND (root-Loader, Elina
 * EL-20261220-10ceeacf). Ein Warenkorb je Markt und Waehrung, 15 Minuten
 * aufbewahrt (Kurse wandern), hoechstens 1,5 s Wartezeit. Im EUR-Markt und
 * ausserhalb der Laufzeit: sofort null, keine Abfrage.
 */
const WS_ABLAGE_MS = 15 * 60 * 1000;
const WS_FRIST_MS = 1500;
const wsAblage = new Map();

const WS_VARIANTE_QUERY = `#graphql
  query WeihnachtsspecialVariante($handle: String!, $country: CountryCode, $language: LanguageCode)
  @inContext(country: $country, language: $language) {
    product(handle: $handle) {
      selectedOrFirstAvailableVariant {
        id
        price {
          amount
          currencyCode
        }
      }
    }
  }
`;

const WS_KASSE_MUTATION = `#graphql
  mutation WeihnachtsspecialKasse($lines: [CartLineInput!]!, $land: CountryCode!) {
    cartCreate(input: {lines: $lines, buyerIdentity: {countryCode: $land}}) {
      cart {
        lines(first: 2) {
          nodes {
            quantity
            cost {
              totalAmount {
                amount
                currencyCode
              }
            }
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

function wsMitFrist(versprechen, ms) {
  let uhr;
  return Promise.race([
    versprechen,
    new Promise((_, nein) => {
      uhr = setTimeout(() => nein(new Error('Frist')), ms);
    }),
  ]).finally(() => clearTimeout(uhr));
}

/**
 * @param {{query: Function, mutate: Function, i18n?: {country?: string}}} storefront
 * @param {{jetzt?: number}} [optionen]
 * @returns {Promise<{waehrung: string, land: string, zeileNetto: number}|null>}
 */
export async function ladeWeihnachtsKasse(storefront, optionen = {}) {
  const jetzt = optionen.jetzt ?? Date.now();
  if (!weihnachtsspecialZeitAktiv(jetzt)) return null;
  const land = String(storefront?.i18n?.country || 'DE').toUpperCase();
  if (land === 'DE' || !storefront?.query || !storefront?.mutate) return null;
  const alt = wsAblage.get(land);
  if (alt && jetzt - alt.ts < WS_ABLAGE_MS) return alt.wert;
  try {
    const wert = await wsMitFrist(
      (async () => {
        const daten = await storefront.query(WS_VARIANTE_QUERY, {
          variables: {handle: WEIHNACHTSSPECIAL.handle},
          cache: storefront.CacheShort ? storefront.CacheShort() : undefined,
        });
        const variante = daten?.product?.selectedOrFirstAvailableVariant;
        const waehrung = variante?.price?.currencyCode;
        if (!variante?.id || !waehrung || waehrung === WEIHNACHTSSPECIAL.waehrung) {
          return null;
        }
        const antwort = await storefront.mutate(WS_KASSE_MUTATION, {
          variables: {lines: [{merchandiseId: variante.id, quantity: 1}], land},
        });
        const erg = antwort?.cartCreate;
        if (erg?.userErrors?.length) throw new Error(erg.userErrors[0]?.message);
        const zeilen = erg?.cart?.lines?.nodes || [];
        if (zeilen.length !== 1 || zeilen[0].quantity !== 1) {
          throw new Error('Warenkorb ohne genau eine Zeile');
        }
        const geld = zeilen[0].cost?.totalAmount;
        const zeileNetto = Number.parseFloat(geld?.amount);
        if (geld?.currencyCode !== waehrung || !(zeileNetto > 0)) {
          throw new Error('Zeile ohne Betrag in der Marktwaehrung');
        }
        return {waehrung, land, zeileNetto};
      })(),
      optionen.fristMs ?? WS_FRIST_MS,
    );
    if (wsAblage.size >= 64) wsAblage.clear();
    wsAblage.set(land, {ts: jetzt, wert});
    return wert;
  } catch (fehler) {
    if (typeof console !== 'undefined') {
      console.warn(
        `[weihnachtsspecial-kasse] ${land}: ${fehler?.message || fehler}; im Ausland gilt der Stand vorher.`,
      );
    }
    return null;
  }
}
