import {CartForm} from '@shopify/hydrogen';
import {
  KAKAO_NORMALFORM_MAX,
  KAKAO_EINZEL,
  KAKAO_ZEILEN,
  SET_GROESSE_MIN,
  UMRECHNUNGS_LAENDER,
  UMRECHNUNG_EINHEIT_CENT,
  kakaoFestbetragGetroffen,
  kakaoPreisschutz,
  kakaoSetArt,
  kakaoSollZeilen,
  kakaoZeilenPlan,
  sortenSetsGleicherMenge,
  stepperEinzelZeilen,
  stepperZusammensetzung,
} from '~/lib/kakao-set-zeile';
import {istBrutto} from '~/lib/preismodus';

/*
 * Stellt nach jeder Zeilen-Aktion die Kakao-Normalform her (Regel und Messung
 * in ~/lib/kakao-set-zeile.js). Aufgerufen aus der Warenkorb-Action
 * (routes/cart.jsx) und dem Warenkorb-Permalink (routes/cart.$lines.jsx),
 * während einer Aktion auch aus dem Code-Link (routes/discount.$code.jsx) und
 * vor der Kasse (routes/cart.attribution.jsx, kakaoVorDerKasse).
 *
 * WARUM AM WARENKORB UND NICHT IN DER KAUFFORM: die 2x/3x-Auswahl der
 * Kaufseite ist nur EIN Weg zu Menge 2/3. Der Stepper im Warenkorb, ein
 * zweites "In den Warenkorb" derselben Sorte und ein Partner-Permalink
 * (/cart/<variante>:3?discount=<code>) führen genauso dorthin, und in jedem
 * dieser Fälle verlöre der Partnercode wieder gegen die Automatik.
 *
 * WIE: der Tausch geschieht AN ORT (cartLinesUpdate mit merchandiseId). Das
 * ist eine Mutation, die Zeilen-id und Zeilen-Attribute bleiben, die
 * Warenkorb-Attribute (_qpx_anon, Herkunft, UTM) werden nicht berührt
 * (gemessen 2026-09-29 an der Storefront-API).
 *
 * NIE TEURER: das Set wird nur gelegt, wenn sein Preis im Markt des
 * Warenkorbs nicht über dem Betrag der Einzelzeile vor Code liegt. In EUR
 * sind beide centgleich, in USD ist das Set billiger, in CHF ist das
 * Create-Set 0,22 bzw. 1,05 teurer (gemessen 2026-09-29) — dort bleibt die
 * Einzelzeile. Die Varianten werden zur Laufzeit über den Handle aufgelöst,
 * nie als ID getippt.
 *
 * GEMISCHTE SETS NIE BILLIGER ALS DAS SORTEN-SET (Elina EL-20260930-9c7bdd63):
 * die drei gemischten Sets tragen in EUR den Staffelpreis, in Fremdwährung
 * rechnet Shopify sie aber um, während die Sorten-Sets dort Festpreise der
 * Markt-Preisliste haben. Gemessen 2026-09-30: USD 1+1 = 139 gegen Sorten-Set
 * 159 und Automatik 165,57 — ein Umleger wäre dort ein stiller Preisnachlass
 * von 16 %, den niemand entschieden hat. Ein gemischtes Set wird darum nur
 * gelegt, wenn es im Markt auch nicht unter dem billigsten Sorten-Set
 * derselben Packungszahl liegt (EUR centgleich, CHF 116 = 116). Bekommt es
 * einen Festpreis in der Preisliste, greift es dort ohne Codeänderung.
 *
 * AB 4 PACKUNGEN IST DER ANKER DER EINZELWEG MIT AUTOMATIK (2026-09-30,
 * Großjob kakao-partnercodes-alle-mengen, s03). Für 4 bis 7 Packungen sind
 * die Sorten-Sets selbst neu, es gibt also kein älteres Set als Maßstab. Die
 * Untergrenze ist dort der gemessene Betrag der Einzelzeilen vor Code, also
 * genau das, was der Kunde ohne Set heute zahlt. Zusammen mit "nie teurer"
 * heißt das: centgleich, bis auf ANKER_TOLERANZ_CENT_JE_ZEILE (Rundung je
 * Einzelzeile). In EUR und USD sind die Sets centgleich (gemessen s02). In CH
 * hält der Takt partner-manager/bin/kakao-set-chf die Festpreise der Sets auf
 * dem gemessenen Einzelweg. In Ländern ohne Preisliste in der Landeswährung
 * (UMRECHNUNGS_LAENDER: LI, GB, PL, SE) gilt das Rundungsband der Umrechnung,
 * Herleitung bei der Konstante.
 *
 * FESTBETRÄGE DE AB 4 PACKUNGEN (Christian 09.10.2026): nach dem Brutto-Kipp
 * kosten die Sets in DE 213 / 266 / 319 / 372 €, der Einzelweg mit 30 %
 * 212,80 / 266,00 / 319,20 / 372,40 €. Dort ist der Festbetrag der Anker
 * (kakaoFestbetragGetroffen: DE, EUR, Preismodus brutto, jede Set-Zeile auf
 * den Cent). Vor dem Kipp greift er nie. Seit dem 10.10. ebenso CH (ganze
 * Franken je Zusammensetzung) und US (ganze Dollar je Größe).
 *
 * MEHRERE SET-ZEILEN (ab 8 Packungen): verglichen wird die SUMME aller
 * Set-Zeilen gegen die Summe der Einzelzeilen. Die Einzelzeilen werden an Ort
 * zu Set-Zeilen; gibt es mehr Set- als Einzelzeilen, werden die übrigen
 * VORHER angelegt, und scheitert danach der Tausch, werden sie wieder
 * entfernt (keine Packung doppelt im Warenkorb).
 *
 * FAIL-SOFT: jeder Lese- oder Auflösefehler lässt das Ergebnis der
 * Kundenaktion unverändert (eine Warnung im Log, kein leerer Warenkorb).
 * Kill-Schalter: env KAKAO_SET_ZEILE=off.
 *
 * WENIGER RUNDREISEN (Großjob vom 13.10.2026 „Warenkorb hängt", Segment s02;
 * Christian: „hängt voll im warenkorb … dauerhaft abstellen"). Gemessen am
 * 13./14.10. von diesem Server, Median je Markt DE/CH/US/AT: eine
 * Warenkorb-Mutation 0,46 bis 0,60 s, eine Abfrage 0,10 bis 0,15 s. Hinter
 * der Kundenaktion standen hier bis zu zwei Mutationen und vier Abfragen
 * nacheinander. Drei Wege, keiner ändert die Preisregel:
 *   1. ZEILEN AUS DER ANTWORT: trägt die Antwort der Mutation die Zeilen
 *      (Mutations-Fragment des Ladens mit denselben Feldern wie ZEILEN_QUERY),
 *      entfällt das Nachlesen. Gemessen gleich in 15 von 15 Fällen, samt
 *      Rabatt-Zuteilungen. Fehlt ein Feld, wird wie bisher nachgelesen.
 *   2. ALLE VARIANTEN IN EINER ABFRAGE (kakaoVariantenVorladen): die 35
 *      Handles der Tabelle zusammen 0,14 bis 0,15 s, ein einzelner 0,10 bis
 *      0,14 s. Einmal je Anfrage, parallel zur Kundenaktion. Der Cache bleibt
 *      CacheShort: ein längerer hieße ältere Preise im Preisschutz.
 *   3. DIREKT AUFS SET nur dort, wo der Preisschutz den gemessenen Einzelweg
 *      nicht braucht: beim Festbetrag-Anker ab 4 Packungen (Land und Währung
 *      der Tabelle, brutto, jede Set-Zeile auf den Cent). Dann schreibt der
 *      Stepper das Set in DIESELBE Mutation (kakaoStepperDirekt), und die
 *      Normalform legt die Soll-Zeilen an Ort ohne den Umweg über die
 *      Einzelpackungen (legeKakaoSetZeile mit `direkt`). Unter 4 Packungen
 *      und in Ländern ohne Festbetrag bleibt der Umweg: dort ist der
 *      Einzelweg im Warenkorb des Kunden der Anker, und den gibt es erst,
 *      wenn die Einzelzeile liegt.
 * 2. und 3. nur auf Wunsch des Aufrufers: der Kakao-Laden ruft sie,
 * qiblanco.com fragt wie bisher. Kill-Schalter für 3.: env KAKAO_SET_DIREKT=off.
 *
 * CODES MIT EINZELWEG (Christian 05.11.2026, ROBINKAKAO: 40 € je Packung, egal
 * wie viele). Der Code gilt nur auf den Einzelpackungen, auf einem Set greift
 * er nicht (gemessen: 3x im Laden 159 € statt 120 €). Liegt er im Warenkorb,
 * bleibt die Kakao-Menge deshalb als Einzelzeilen: Schritt 1 läuft, Schritt 2
 * entfällt. Seine Eingabe löst ein liegendes Set auf, sein Entfernen legt das
 * Set wieder. Andere Codes lösen hier nichts aus, ihr Warenkorb bleibt centgleich:
 * eine Code-Aktion wirkt nur mit codeWirkt, das kakaoCodeAktionWirkt vorher bestimmt.
 * Gilt der Code auf den Einzelzeilen nicht (abgelaufen, deaktiviert), zählt der
 * Warenkorb wie ohne Code. Die Liste steht nur in dieser .server-Datei und
 * erreicht den Browser nie.
 *
 * AKTION AUF DER EINZELPACKUNG (22.12.2026, Weihnachtsspecial Awake): läuft ein
 * Aktionsrabatt, reicht der Aufrufer `aktion: true`. Dann entscheidet auch beim
 * Festbetrag der gemessene Einzelweg (aktionsSchutz), und Weg 3 entfällt,
 * weil er den Einzelweg nicht misst. Ein Partnercode greift auf dem Set, neben
 * der Aktion nicht (dort meldet Shopify auch ihn als applicable: false). Ob und
 * wie viel ein Code auf dem Set abzieht (5 bis 30 %), zeigt darum erst das Set
 * selbst: es wird immer gelegt und die Summe des Warenkorbs davor und danach
 * verglichen. Ist er teurer (kleiner Nachlass, Tippfehler, abgelaufen, Code für
 * andere Ware), gehen die Zeilen zurück auf Einzelpackungen.
 * Code-Eingabe und Code-Entfernen ordnen die Zeilen dann neu, und ein liegendes
 * Set ab 4 Packungen wird dabei ebenso gegen den Einzelweg gemessen, auch wenn
 * der Kunde seine Menge ändert oder es gerade in den Korb legt (`geaendert`,
 * der Permalink legt den ganzen Korb neu). Ohne `aktion` bleibt alles wie vorher.
 *
 * GEMISCHT AB 4 PACKUNGEN WÄHREND DER AKTION (28.12.2026): mit 2 oder mehr
 * Create liegt Awake einzeln und Create daneben als eigenes Set
 * (kakaoGeteiltPlan, geteiltLegen). Nur so zählt Shopify jede Awake-Tüte zum
 * Aktionspreis, ohne dass ein Rabatt geändert wird. Die Kakao-Zeilen gehen
 * direkt dorthin, dann entscheidet ihr gemessener Betrag gegen das gemischte
 * Set; ist er nicht kleiner, liegen wieder die Zeilen davor und alles läuft
 * wie oben.
 * MIT CODE liegen beide Formen nacheinander und es zählt der ganze Warenkorb:
 * Shopify nimmt für ihn die Aktion oder den Code, nie beides. Awake zum
 * Aktionspreis nimmt also auch einem QiOne seinen Code (gemessen 28.12.2026,
 * 2+2 und QiOne mit DNX: 1.389,10 € im gemischten Set, 1.438 € geteilt).
 * Alles zur Aktion steht nur in dieser .server-Datei: kakao-set-zeile.js lädt
 * jede Seite mit.
 */
const ZEILEN_AKTIONEN = new Set([
  CartForm.ACTIONS.LinesAdd,
  CartForm.ACTIONS.LinesUpdate,
  CartForm.ACTIONS.LinesRemove,
]);

export const KAKAO_EINZELWEG_CODES = ['ROBINKAKAO'];

/** Steht dieser Code auf der Einzelweg-Liste? (groß/klein egal) */
export function istKakaoEinzelwegCode(code) {
  return KAKAO_EINZELWEG_CODES.includes(String(code ?? '').trim().toUpperCase());
}

// Neben einer fremden Kakao-Zeile plant kakaoZeilenPlan nur Schritt 1 und kein
// Set. Genau das braucht der Einzelweg, also fragt er mit dieser Zeile. Sie
// erscheint nie im Plan: fremde Zeilen werden nicht mitgerechnet.
const NUR_SCHRITT_1 = {handle: 'crystal-cacao-einzelweg'};

// Bewusst ohne #graphql-Kennung: diese Abfragen gehören nicht in die
// Codegen-Typen (storefrontapi.generated.d.ts bleibt unberührt).
const VARIANTE_QUERY = `
  query KakaoSetVariante(
    $handle: String!
    $country: CountryCode
    $language: LanguageCode
  ) @inContext(country: $country, language: $language) {
    product(handle: $handle) {
      selectedOrFirstAvailableVariant {
        id
        availableForSale
        price {
          amount
          currencyCode
        }
      }
    }
  }
`;

/** Die Handles der Tabelle in fester Reihenfolge (Alias k0, k1, …). */
const KAKAO_HANDLES = Object.keys(KAKAO_ZEILEN);

// Dieselben Felder wie VARIANTE_QUERY, für alle Handles in einer Abfrage.
const VARIANTEN_QUERY = `
  query KakaoSetVarianten(
    $country: CountryCode
    $language: LanguageCode
  ) @inContext(country: $country, language: $language) {
${KAKAO_HANDLES.map(
  (handle, i) => `    k${i}: product(handle: ${JSON.stringify(handle)}) {
      selectedOrFirstAvailableVariant {
        id
        availableForSale
        price {
          amount
          currencyCode
        }
      }
    }`,
).join('\n')}
  }
`;

const ZEILEN_QUERY = `
  query KakaoSetZeilen($cartId: ID!) {
    cart(id: $cartId) {
      cost {
        totalAmount {
          amount
        }
      }
      discountCodes {
        code
        applicable
      }
      lines(first: 100) {
        nodes {
          id
          quantity
          attributes {
            key
            value
          }
          merchandise {
            ... on ProductVariant {
              id
              product {
                handle
              }
            }
          }
          cost {
            totalAmount {
              amount
              currencyCode
            }
          }
          discountAllocations {
            discountedAmount {
              amount
            }
            ... on CartCodeDiscountAllocation {
              code
            }
          }
        }
      }
    }
  }
`;

function warnen(text) {
  if (typeof console !== 'undefined') console.warn(`[kakao-set-zeile] ${text}`);
}

/** Zählt Rundreisen mit, wenn der Aufrufer ein Messobjekt mitgibt. */
function zaehle(messung, art) {
  if (messung && typeof messung === 'object') messung[art] = (messung[art] || 0) + 1;
}

/** Hat eine Mutation gegriffen? (errors: GraphQL, userErrors: Shopify) */
function gescheitert(r) {
  return !r?.cart || Boolean(r?.errors?.length) || Boolean(r?.userErrors?.length);
}

// createHydrogenContext legt je Anfrage EINEN Storefront-Client an; an ihm
// hängt die eine Varianten-Abfrage dieser Anfrage.
const variantenJeAnfrage = new WeakMap();

/**
 * Weg 2: die Varianten aller Kakao-Handles in EINER Abfrage, einmal je
 * Anfrage. Der Aufrufer startet das parallel zur Kundenaktion, variante()
 * wartet dann nur noch auf dieses Ergebnis. Scheitert die Abfrage oder fehlt
 * darin ein Handle, fragt variante() wie bisher einzeln (FAIL-SOFT). Ohne
 * Vorladen ändert sich nichts.
 *
 * @param {any} storefront
 * @returns {Promise<Map<string, any> | null>}
 */
export function kakaoVariantenVorladen(storefront) {
  if (!storefront || typeof storefront !== 'object' || typeof storefront.query !== 'function') {
    return Promise.resolve(null);
  }
  let tabelle = variantenJeAnfrage.get(storefront);
  if (!tabelle) {
    tabelle = Promise.resolve()
      .then(() => storefront.query(VARIANTEN_QUERY, {cache: storefront.CacheShort()}))
      .then((daten) => {
        const karte = new Map();
        KAKAO_HANDLES.forEach((handle, i) => {
          if (!daten || !Object.prototype.hasOwnProperty.call(daten, `k${i}`)) return;
          const v = daten[`k${i}`]?.selectedOrFirstAvailableVariant;
          karte.set(handle, v?.id ? v : null);
        });
        return karte;
      })
      .catch(() => null);
    variantenJeAnfrage.set(storefront, tabelle);
  }
  return tabelle;
}

async function variante(storefront, handle, messung) {
  const vorgeladen = storefront ? variantenJeAnfrage.get(storefront) : undefined;
  if (vorgeladen) {
    const tabelle = await vorgeladen;
    if (tabelle?.has(handle)) return tabelle.get(handle);
  }
  try {
    zaehle(messung, 'abfragen');
    const {product} = await storefront.query(VARIANTE_QUERY, {
      variables: {handle},
      cache: storefront.CacheShort(),
    });
    const v = product?.selectedOrFirstAvailableVariant;
    return v?.id ? v : null;
  } catch {
    return null;
  }
}

/** Merkmal, das der Deal-Knopf an jede BF-Deal-Zeile hängt (bf-deals-daten.js). */
export const BF_DEAL_MERKMAL_SERVER = '_bf_deal';

/** Trägt dieser Warenkorb-Knoten das BF-Deal-Merkmal? */
export function istBfDealKnoten(z) {
  return (z?.attributes || []).some((a) => a?.key === BF_DEAL_MERKMAL_SERVER && a?.value);
}

/** Eine Warenkorb-Zeile in der Form, mit der hier gerechnet wird. */
function zeileAusKnoten(z) {
  const netto = Number.parseFloat(z.cost?.totalAmount?.amount);
  const code = (z.discountAllocations || [])
    .filter((a) => a.code)
    .reduce((s, a) => s + Number.parseFloat(a.discountedAmount?.amount || 0), 0);
  const handle = z.merchandise?.product?.handle;
  return {
    id: z.id,
    varianteId: z.merchandise?.id,
    quantity: z.quantity,
    // BF-Deal-Zeilen (Merkmal _bf_deal) rechnet die Normalform nie mit: der
    // BF-Code gilt nur auf genau diesem Set, ein Umlegen auf ein größeres Set
    // oder Einzelpackungen nähme dem Kunden den Pre-Sale-Preis (Notbahn
    // 20261119, Kundin NL: ab 2 Bundles Normalpreis). Der Präfix macht die
    // Zeile für KAKAO_ZEILEN unsichtbar und auch nicht zur fremden Kakao-Zeile.
    handle: istBfDealKnoten(z) && handle ? `bf-deal:${handle}` : handle,
    // Was der Kunde für die Zeile zahlt, nach allen Rabatten.
    netto,
    // Betrag der Zeile VOR einem Code (nach der Automatik): damit wird das
    // Set verglichen, denn auf dem Set greift der Code ja noch dazu.
    vorCode: Number.isFinite(netto) ? netto + code : NaN,
    waehrung: z.cost?.totalAmount?.currencyCode,
  };
}

async function korbLesen(storefront, cartId, messung) {
  zaehle(messung, 'abfragen');
  const {cart} = await storefront.query(ZEILEN_QUERY, {
    variables: {cartId},
    cache: storefront.CacheNone(),
  });
  return {
    zeilen: (cart?.lines?.nodes || []).map(zeileAusKnoten),
    codes: cart?.discountCodes || [],
    // Was der Kunde für den ganzen Warenkorb zahlt, nach allen Rabatten.
    summeCent: Math.round(Number.parseFloat(cart?.cost?.totalAmount?.amount) * 100),
  };
}

async function zeilenLesen(storefront, cartId, messung) {
  return (await korbLesen(storefront, cartId, messung)).zeilen;
}

/*
 * Weg 1: die Zeilen aus der Antwort der Mutation, wenn sie alles trägt, was
 * ZEILEN_QUERY liest (auch die ersten 100 Zeilen wie dort). Sonst null, und
 * es wird nachgelesen.
 */
// attributes (BF-Deal-Merkmal) ist dort bewusst keine Pflicht: qiblanco.com
// bekommt aus der Mutation keine Zeilen (Hydrogen-Standardfragment) und liest
// immer ZEILEN_QUERY, das die Merkmale trägt.
function zeilenAusAntwort(result) {
  const knoten = result?.cart?.lines?.nodes;
  if (!Array.isArray(knoten)) return null;
  const vollstaendig = knoten.every(
    (z) =>
      z?.id &&
      Number.isFinite(z?.quantity) &&
      z?.merchandise?.product &&
      z?.cost?.totalAmount &&
      Array.isArray(z?.discountAllocations),
  );
  return vollstaendig ? knoten.map(zeileAusKnoten) : null;
}

async function zeilenNach(storefront, result, messung) {
  return zeilenAusAntwort(result) ?? (await zeilenLesen(storefront, result.cart.id, messung));
}

/** Zeilen und Codes: aus der Antwort, wenn sie beides trägt, sonst eine Abfrage. */
async function korbNach(storefront, result, messung) {
  const zeilen = zeilenAusAntwort(result);
  const codes = result?.cart?.discountCodes;
  const codesLesbar =
    Array.isArray(codes) && codes.every((c) => typeof c?.applicable === 'boolean');
  if (zeilen && codesLesbar) return {zeilen, codes};
  return korbLesen(storefront, result.cart.id, messung);
}

const einzelwegCodes = (codes) => codes.filter((c) => istKakaoEinzelwegCode(c?.code));
const einzelwegGilt = (codes) => einzelwegCodes(codes).some((c) => c.applicable);

/**
 * VOR dem Code-Update fragen: soll diese Code-Aktion die Kakao-Zeilen neu ordnen?
 * Ja, wenn ein Code der Einzelweg-Liste dabei ist oder die Liste leer wird und
 * vorher einer lag. Nur der zweite Fall kostet eine Abfrage, und nur beim
 * Entfernen. Alles andere läuft wie ohne diesen Schritt.
 * Während einer Aktion (Kopf der Datei) wirkt jede Code-Aktion.
 * @param {{cart: any, storefront: any, codes: string[], aktion?: boolean, messung?: object}} args
 */
export async function kakaoCodeAktionWirkt({cart, storefront, codes, aktion, messung}) {
  if (aktion === true || codes.some(istKakaoEinzelwegCode)) return true;
  const cartId = cart?.getCartId?.();
  if (codes.length || !cartId || !storefront) return false;
  try {
    const korb = await korbLesen(storefront, cartId, messung);
    return einzelwegCodes(korb.codes).length > 0;
  } catch (fehler) {
    warnen(`Codes vor dem Update nicht lesbar: ${fehler?.message || fehler}`);
    return false;
  }
}

/**
 * Die zweite Sorte kam nicht in den Warenkorb, die erste steht schon auf ihrer
 * Einzelform: die Zeilen zurück auf den Stand davor, sonst fehlen Packungen.
 */
async function einzelformAufheben({cart, storefront, cartId, zeilen, plan, messung}) {
  const setzen = [];
  for (const z of plan.einzelform) {
    const vorher = zeilen.find((x) => x.id === z.id);
    const v = vorher && (await variante(storefront, vorher.handle, messung));
    if (!v) return null;
    setzen.push({id: z.id, merchandiseId: v.id, quantity: vorher.quantity});
  }
  const wieder = [];
  for (const id of plan.entfernen) {
    const vorher = zeilen.find((x) => x.id === id);
    const v = vorher && (await variante(storefront, vorher.handle, messung));
    if (!v) return null;
    wieder.push({merchandiseId: v.id, quantity: vorher.quantity});
  }
  let r = null;
  if (setzen.length) {
    zaehle(messung, 'mutationen');
    r = await cart.updateLines(setzen, {cartId});
    if (gescheitert(r)) return null;
  }
  if (wieder.length) {
    zaehle(messung, 'mutationen');
    r = await cart.addLines(wieder, {cartId});
    if (gescheitert(r)) return null;
  }
  return r;
}

/**
 * Schritt 1: je Sorte EINE Einzelpackungs-Zeile mit der Gesamtmenge, in EINER
 * Mutation (Menge 0 entfernt die übrigen Zeilen derselben Sorte), eine zweite
 * Sorte kommt als neue Zeile dazu. Scheitert nur diese, liegt wieder der Stand
 * davor im Warenkorb.
 * @returns {Promise<{ok: boolean, r: any}>} r: letzte Antwort oder null
 */
async function einzelformLegen({cart, storefront, cartId, zeilen, plan, messung}) {
  const aendern = [];
  for (const z of plan.einzelform) {
    const v = await variante(storefront, z.handle, messung);
    if (!v) {
      warnen(`${z.handle} nicht auflösbar - Warenkorb bleibt wie er ist`);
      return {ok: false, r: null};
    }
    aendern.push({id: z.id, merchandiseId: v.id, quantity: z.quantity});
  }
  for (const id of plan.entfernen) aendern.push({id, quantity: 0});
  const anlegen = [];
  for (const z of plan.hinzu) {
    const v = await variante(storefront, z.handle, messung);
    if (!v) {
      warnen(`${z.handle} nicht auflösbar - Warenkorb bleibt wie er ist`);
      return {ok: false, r: null};
    }
    anlegen.push({merchandiseId: v.id, quantity: z.quantity});
  }
  let letzte = null;
  try {
    if (aendern.length) {
      zaehle(messung, 'mutationen');
      const r = await cart.updateLines(aendern, {cartId});
      if (gescheitert(r)) {
        warnen(`Einzelform gescheitert: ${JSON.stringify(r?.errors || r?.userErrors || [])}`);
        return {ok: false, r: null};
      }
      letzte = r;
    }
    if (anlegen.length) {
      zaehle(messung, 'mutationen');
      const r = await cart.addLines(anlegen, {cartId});
      if (gescheitert(r)) {
        warnen(`Einzelform (neue Zeile) gescheitert: ${JSON.stringify(r?.errors || r?.userErrors || [])}`);
        const davor = await einzelformAufheben({cart, storefront, cartId, zeilen, plan, messung});
        return {ok: false, r: davor ?? letzte};
      }
      letzte = r;
    }
    return {ok: true, r: letzte};
  } catch (e) {
    warnen(`Einzelform abgebrochen: ${e?.message || e}`);
    const davor = kakaoVon(zeilen);
    const soll = [
      ...davor
        .filter((z) => !plan.entfernen.includes(z.id))
        .map((z) => plan.einzelform.find((x) => x.id === z.id) || z),
      ...plan.hinzu,
    ];
    return nachAbbruch({cart, storefront, cartId, davor, soll, messung});
  }
}

/**
 * Liegt ein Set mit Awake im Warenkorb (nur Awake hat die Aktion)? Mit
 * `geaendert` ({id} je Zeile) zählt nur ein Set, dessen Zeile der Kunde gerade
 * geändert hat.
 */
function liegtSet(zeilen, geaendert) {
  return zeilen.some((z) => {
    if (!kakaoSetArt(z.handle)?.je.awake) return false;
    return !geaendert || geaendert.some((g) => g?.id === z.id);
  });
}

/** Liegt ein Set mit 2 oder 3 Packungen? */
const klein = (zeilen) =>
  zeilen.some((z) => kakaoSetArt(z.handle)?.packungen < SET_GROESSE_MIN);

/** Ein einzelner Ausfall von Shopify zählt während der Aktion nicht. */
const zweimal = (tu) => tu().catch(tu);
/** Dieselben Zeilen, jede mit ihrer `variante` (null: nicht auflösbar). */
const mitVarianten = (storefront, zeilen, messung) =>
  Promise.all(
    zeilen.map(async (z) => ({
      ...z,
      variante: z.variante ?? (await variante(storefront, z.handle, messung)),
    })),
  );
const kakaoVon = (zeilen) => zeilen.filter((z) => KAKAO_ZEILEN[z.handle]);
const gleicheZeile = (x, y) => x.handle === y.handle && x.quantity === y.quantity;
const gleicheForm = (xs, ys) =>
  xs.length === ys.length && xs.every((x) => ys.some((y) => gleicheZeile(x, y)));

/** Mehr zieht die Mengenautomatik nie ab: 30 % ab 4, 159 statt 228 € bei 3. */
const MENGENAUTOMATIK_MAX = 0.31;

/** Diese Ablehnungen vergleichen Preise ohne Code; mit Code misst der Warenkorb. */
const MIT_CODE_MESSEN = [
  'nie_teurer',
  'nie_teurer_als_umrechnung',
  'nie_billiger_als_umrechnung',
];

/**
 * kakaoPreisschutz während einer Aktion (Weihnachtsspecial Awake bis
 * 31.12.2026): ihr Rabatt auf der Einzelpackung kann den Einzelweg billiger
 * machen als den Festbetrag (4 Awake 156 statt 213 €). Der gilt dann nur, wenn
 * er höchstens um seine Rundung (UMRECHNUNG_EINHEIT_CENT je Set-Stück, 213 gegen
 * 212,80 €) über dem Einzelweg liegt. Mit einem Code (mitCode) sagt der Preis
 * des Sets allein nichts: dann ist es hier frei und wird im Warenkorb gemessen.
 * Ist gemessen, um wie viel er mit dem Set teurer ist (mehrCent), gilt nur das.
 * Für 2 und 3 Packungen mit Awake ebenso (mit 5 % kostet das Set 2+1 151,05 €,
 * einzeln sind es 154 €) und in umgerechneter Währung auch darüber (GB, 3+1 mit
 * 30 %: im Set 156,10 GBP, einzeln 198,80 GBP).
 * @param {any} p  wie kakaoPreisschutz, dazu je, aktion, mitCode, mehrCent
 * @returns {{ok: boolean, grund: string}}
 */
function aktionsSchutz({aktion, mitCode, mehrCent, je, ...p}) {
  const schutz = kakaoPreisschutz(p);
  if (aktion !== true) return schutz;
  if (mitCode && je.awake && (p.packungen < SET_GROESSE_MIN || p.umgerechnet)) {
    if (mehrCent === undefined) {
      return MIT_CODE_MESSEN.includes(schutz.grund) ? {ok: true, grund: 'wird_gemessen'} : schutz;
    }
    return mehrCent <= 0
      ? {ok: true, grund: 'gemessen'}
      : {ok: false, grund: 'nie_teurer_als_aktion'};
  }
  if (schutz.grund !== 'anker_festbetrag') return schutz;
  const mehr = mehrCent ?? (mitCode ? 0 : p.setCent - p.zeileCent);
  return mehr > UMRECHNUNG_EINHEIT_CENT * (p.setStueck || 1)
    ? {ok: false, grund: 'nie_teurer_als_aktion'}
    : schutz;
}

/**
 * Während einer Aktion auf der Awake-Einzelpackung: Awake einzeln, Create
 * daneben als eigenes Set („jede Awake-Tüte 39 €, Create zum normalen
 * Paketpreis", Elina EL-20261219-5fdfd224). Liegen beide Sorten einzeln, nimmt
 * Shopify ab 4 Packungen mit 2 oder mehr Create die Mengenautomatik für alle
 * Tüten; ein Create-Set trägt sie nicht. Gemessen 28.12.2026: 2+2 200 statt
 * 213 €, 3+3 276 statt 319 €.
 *
 * @param {Array<{handle: string, quantity: number}>} zeilen
 * @returns {null | {kakao: Array<object>,
 *   soll: Array<{handle: string, quantity: number}>,
 *   gemischt: Array<{handle: string, quantity: number}>,
 *   einzeln: Array<{handle: string, quantity: number}>}}
 *   soll: die geteilte Form, gemischt: die Set-Zeilen, die sonst lägen,
 *   einzeln: dieselben Create als Einzelpackungen. null: unter 4 Packungen, kein
 *   Awake, unter 2 Create oder eine fremde Kakao-Zeile (dann nie ein Set, wie
 *   in kakaoZeilenPlan).
 */
function kakaoGeteiltPlan(zeilen) {
  const kakao = kakaoVon(zeilen);
  const menge = (sorte) =>
    kakao.reduce((n, z) => n + KAKAO_ZEILEN[z.handle][sorte] * (Number(z.quantity) || 0), 0);
  const je = {awake: menge('awake'), create: menge('create')};
  if (je.awake < 1 || je.create < 2 || je.awake + je.create < SET_GROESSE_MIN) return null;
  if (zeilen.some((z) => z.handle?.startsWith('crystal-cacao') && !KAKAO_ZEILEN[z.handle])) {
    return null;
  }
  const gemischt = kakaoSollZeilen(je);
  const sets = kakaoSollZeilen({awake: 0, create: je.create});
  if (!gemischt || !sets) return null;
  return {
    kakao,
    gemischt,
    soll: [{handle: KAKAO_EINZEL.awake, quantity: je.awake}, ...sets],
    einzeln: [{handle: KAKAO_EINZEL.create, quantity: je.create}],
  };
}

/**
 * Scheitert ein Umlegen oder bleibt die Antwort aus, zählt, was wirklich liegt:
 * steht `soll` schon, bleibt es, sonst gehen die Zeilen zurück auf `davor`.
 * So fehlt keine Packung und keine liegt doppelt.
 * @returns {Promise<{ok: boolean, r: any}>} ok: `soll` liegt
 */
async function nachAbbruch({cart, storefront, cartId, davor, soll, messung}) {
  const liegen = kakaoVon(await zweimal(() => zeilenLesen(storefront, cartId, messung)));
  if (gleicheForm(soll, liegen)) return {ok: true, r: null};
  const fehlt = davor.filter((z) => !liegen.some((l) => l.id === z.id && gleicheZeile(l, z)));
  const umkehr = [
    ...(await mitVarianten(storefront, fehlt, messung)).map((z) => ({
      id: z.id,
      merchandiseId: z.variante.id,
      quantity: z.quantity,
    })),
    ...liegen.filter((l) => !davor.some((z) => z.id === l.id)).map(({id}) => ({id, quantity: 0})),
  ];
  if (!umkehr.length) return {ok: false, r: null};
  return zweimal(async () => {
    zaehle(messung, 'mutationen');
    const r = await cart.updateLines(umkehr, {cartId});
    if (gescheitert(r)) throw new Error(JSON.stringify(r?.errors || r?.userErrors || []));
    return {ok: false, r};
  });
}

/**
 * Legt die Kakao-Zeilen auf genau die Zeilen `soll`, je {handle, quantity,
 * variante}: vorhandene an Ort in EINER Mutation, danach fehlende als neue
 * Zeile (die fehlen nur, wenn keine Zeile entfällt). Scheitert ein Schritt,
 * entscheidet nachAbbruch; liegt danach nicht `soll`, folgt genau ein zweiter
 * Versuch an den frisch gelesenen Zeilen.
 * @returns {Promise<{ok: boolean, r: any}>} r: letzte Antwort, null ohne Mutation
 */
async function zeilenUmlegen({cart, storefront, cartId, kakao, soll, messung, nochmal = true}) {
  const frei = [...kakao];
  const nimm = (pruefe) => {
    const i = frei.findIndex(pruefe);
    return i < 0 ? null : frei.splice(i, 1)[0];
  };
  // Trägt eine Soll-Zeile ihre id (Rückweg), kommt sie auf dieselbe Zeile.
  const zuordnung = soll.map((s) => ({s, zeile: nimm((z) => z.id === s.id)}));
  for (const e of zuordnung) e.zeile ??= nimm((z) => z.handle === e.s.handle);
  for (const e of zuordnung) e.zeile ??= nimm(() => true);
  const bewegt = zuordnung.filter(({s, zeile}) => zeile && !gleicheZeile(zeile, s));
  const anlegen = zuordnung.filter(({zeile}) => !zeile);
  const auf = (id, {variante: v, quantity}) => ({id, merchandiseId: v.id, quantity});
  const weg = ({id}) => ({id, quantity: 0});
  let r = null;
  const mutiere = async (art, zeilen) => {
    if (!zeilen.length) return;
    zaehle(messung, 'mutationen');
    const antwort = await cart[art](zeilen, {cartId});
    if (gescheitert(antwort)) {
      throw new Error(JSON.stringify(antwort?.errors || antwort?.userErrors || []));
    }
    r = antwort;
  };
  try {
    const schritte = [
      ['updateLines', [...bewegt.map(({s, zeile}) => auf(zeile.id, s)), ...frei.map(weg)]],
      ['addLines', anlegen.map(({s}) => ({merchandiseId: s.variante.id, quantity: s.quantity}))],
    ];
    // Nur Create: die Reihenfolge wie ohne Aktion.
    if (!soll.some((z) => KAKAO_ZEILEN[z.handle].awake)) schritte.reverse();
    for (const schritt of schritte) await mutiere(...schritt);
    return {ok: true, r};
  } catch (e) {
    warnen(`Zeilen umlegen gescheitert: ${e?.message || e}`);
  }
  const u = await nachAbbruch({cart, storefront, cartId, davor: kakao, soll, messung});
  // Nur die Antwort ging verloren: die letzte davor ist veraltet, also neu lesen
  // lassen. Sonst läge das Create-Set ein zweites Mal (322 statt 200 €).
  if (u.ok) return {ok: true, r: {cart: {id: cartId}}};
  r = u.r ?? r;
  if (!nochmal) return {ok: false, r};
  const liegen = kakaoVon(await zweimal(() => zeilenLesen(storefront, cartId, messung)));
  const neu = {cart, storefront, cartId, kakao: liegen, soll, messung, nochmal: false};
  const zweiter = await zeilenUmlegen(neu);
  return {ok: zweiter.ok, r: zweiter.r ?? r};
}

/**
 * Aktion, gemischt ab 4 Packungen: Awake einzeln, Create als eigenes Set (Kopf
 * der Datei). So bleibt es nur, wenn die Aktion auf Awake wirklich abzieht (mehr
 * als die Mengenautomatik je gibt), das Create-Set weniger kostet als seine
 * Einzelpackungen und alles zusammen weniger als das gemischte Set.
 * Mit Code (mitCode) wird auch das gemischte Set gelegt und gemessen, verglichen
 * wird der ganze Warenkorb (1 Awake + 5 Create mit 5 %: 305 € geteilt, 303,05 €
 * im gemischten Set). Ist es so nicht teurer, bleibt es, wenn neben ihm ein Code
 * gilt oder die Aktion ihn sonst auf anderer Ware verdrängt.
 * @returns {Promise<{liegt: boolean, r: any}>} liegt: so bleibt der Warenkorb,
 *   sonst liegen die Zeilen davor. r: letzte Antwort, null ohne Mutation
 */
async function geteiltLegen({cart, storefront, cartId, zeilen, mitCode, messung}) {
  const plan = kakaoGeteiltPlan(zeilen);
  if (!plan) return {liegt: false, r: null};
  const varianten = new Map();
  const mitVariante = (liste) =>
    Promise.all(
      liste.map(async (z) => {
        if (!varianten.has(z.handle)) varianten.set(z.handle, variante(storefront, z.handle, messung));
        return {...z, variante: await varianten.get(z.handle)};
      }),
    );
  const [soll, gemischt, davor, einzeln] = await Promise.all(
    [plan.soll, plan.gemischt, plan.kakao, plan.einzeln].map(mitVariante),
  );
  if (
    !soll.every((s) => s.variante?.availableForSale) ||
    ![...soll, ...gemischt, ...einzeln].every(
      (s) => s.variante?.price?.currencyCode === davor[0].waehrung,
    ) ||
    !davor.every((z) => z.variante)
  ) {
    return {liegt: false, r: null};
  }

  let stand = null;
  let r = null;
  const lege = async (nach) => {
    const kakao = await mitVariante(kakaoVon(stand?.zeilen || zeilen));
    const u = await zeilenUmlegen({cart, storefront, cartId, kakao, soll: nach, messung});
    r = u.r ?? r;
    if (mitCode && (u.r || !stand)) {
      stand = await zweimal(() => korbLesen(storefront, cartId, messung));
    } else if (u.r) {
      stand = {zeilen: await zweimal(() => zeilenNach(storefront, r, messung))};
    }
    return u.ok;
  };
  const listenCent = (liste) =>
    liste.reduce((n, s) => n + Math.round(s.variante.price.amount * 100) * s.quantity, 0);
  const kostet = () => {
    const cent = (pruefe) =>
      kakaoVon(stand?.zeilen || zeilen)
        .filter(pruefe)
        .reduce((n, z) => n + Math.round(z.netto * 100), 0);
    const kakao = cent(() => true);
    const awake = cent((z) => z.handle === KAKAO_EINZEL.awake);
    const codeGilt = Boolean(stand?.codes?.some((c) => c.applicable));
    return {kakao, awake, codeGilt, alles: mitCode ? stand.summeCent : kakao};
  };

  const setGeht = gemischt.every((s) => s.variante.availableForSale);
  let set = {alles: setGeht ? listenCent(gemischt) : Infinity};
  let geteilt;
  // Zuerst, was schon liegt: das spart eine Mutation.
  const formen = gleicheForm(plan.kakao, plan.soll) ? [soll, gemischt] : [gemischt, soll];
  for (const form of mitCode && setGeht ? formen : [soll]) {
    if (!(await lege(form))) return {liegt: false, r};
    if (form === soll) geteilt = kostet();
    else set = kostet();
  }
  const wirkt = geteilt.awake < listenCent(soll.slice(0, 1)) * (1 - MENGENAUTOMATIK_MAX);
  let bleibt = null;
  if (geteilt.alles < set.alles) {
    if (wirkt && geteilt.kakao - geteilt.awake < listenCent(einzeln)) bleibt = soll;
  } else if (mitCode && (wirkt || set.codeGilt)) {
    bleibt = gemischt;
  }
  if (bleibt && (await lege(bleibt))) return {liegt: true, r};
  // Ist davon etwas ausverkauft, bleibt das gemischte Set (2+2 213 statt 244 €).
  if (!(await lege(davor))) await lege(gemischt);
  return {liegt: false, r};
}

/** Der Plan, der die Kakao-Zeilen auf Einzelpackungen stellt, ohne Set. */
const nurEinzelform = (zeilen) => kakaoZeilenPlan([...zeilen, NUR_SCHRITT_1]);

/**
 * Preis (Cent) des billigsten Sorten-Sets derselben Packungszahl im Markt
 * des Warenkorbs; NaN, wenn keins lesbar ist (dann bleibt es beim alten Weg).
 */
async function sortenSetUntergrenzeCent(storefront, packungen, waehrung, messung) {
  const handles = Object.values(sortenSetsGleicherMenge(packungen)).filter(Boolean);
  const cents = [];
  for (const h of handles) {
    const v = await variante(storefront, h, messung);
    const cent = Math.round(Number.parseFloat(v?.price?.amount) * 100);
    if (v && v.price?.currencyCode === waehrung && Number.isFinite(cent)) {
      cents.push(cent);
    }
  }
  return cents.length ? Math.min(...cents) : NaN;
}

function aus(env) {
  return String(env?.KAKAO_SET_ZEILE ?? '').toLowerCase() === 'off';
}

function direktAus(env) {
  return String(env?.KAKAO_SET_DIREKT ?? '').toLowerCase() === 'off';
}

/*
 * Weg 3, die Bedingung: entscheidet der Preisschutz ohne den gemessenen
 * Einzelweg? Genau beim Festbetrag-Anker (kakaoPreisschutz, zweiter Zweig):
 * ab SET_GROESSE_MIN Packungen, jede Set-Variante verfügbar und in der Währung
 * des Warenkorbs, und jede kostet in Land und Währung der Tabelle, brutto, auf
 * den Cent ihren Festbetrag. Dann sagt kakaoPreisschutz für JEDEN lesbaren
 * Einzelweg „anker_festbetrag" (test/kakao-set-zeile-server.test.mjs pinnt
 * das), also liegt am Ende dasselbe Set wie auf dem Umweg.
 */
function festbetragEntscheidet({storefront, packungen, waehrung, sets}) {
  if (!(packungen >= SET_GROESSE_MIN) || !waehrung || !sets.length) return false;
  const lesbar = sets.every(
    (s) => s.variante?.availableForSale && s.variante.price?.currencyCode === waehrung,
  );
  return (
    lesbar &&
    kakaoFestbetragGetroffen({
      land: storefront.i18n?.country,
      waehrung,
      brutto: istBrutto(),
      sets: sets.map((s) => ({
        packungen: (s.je?.awake || 0) + (s.je?.create || 0),
        je: s.je,
        cent: Math.round(Number.parseFloat(s.variante.price?.amount) * 100),
      })),
    })
  );
}

/*
 * Weg 3 in der Normalform: die Kakao-Zeilen in EINER Mutation an Ort zu den
 * Soll-Set-Zeilen, statt erst die Einzelpackungen (Mutation), dann nachlesen,
 * dann das Set (zweite Mutation). Nur beim Festbetrag-Anker und nur, wenn
 * keine Zeile neu angelegt werden muss.
 * null: nicht anwendbar, nichts geändert. Sonst {r, zeilen}: die Antwort (null,
 * wenn die Mutation scheiterte) und die Zeilen danach; der klassische Weg
 * macht daran weiter, falls die Normalform noch nicht steht.
 */
async function normalformDirekt({cart, storefront, cartId, zeilen, kandidat, messung}) {
  const kakao = zeilen.filter((z) => KAKAO_ZEILEN[z.handle]);
  if (!kakao.length || kandidat.sets.length > kakao.length) return null;
  const waehrung = kakao[0].waehrung;
  if (!kakao.every((z) => z.waehrung === waehrung && Number.isFinite(z.vorCode))) {
    return null;
  }
  const sets = [];
  for (const s of kandidat.sets) {
    sets.push({...s, variante: await variante(storefront, s.handle, messung)});
  }
  if (!festbetragEntscheidet({storefront, packungen: kandidat.packungen, waehrung, sets})) {
    return null;
  }

  // Zuordnung Set -> Zeile: zuerst die Zeile, die schon dieses Set ist, dann
  // jede übrige. Was keinem Set zufällt, geht auf Menge 0.
  const frei = [...kakao];
  const nimm = (pruefe) => {
    const i = frei.findIndex(pruefe);
    return i < 0 ? null : frei.splice(i, 1)[0];
  };
  const zuordnung = sets.map((s) => ({s, zeile: nimm((z) => z.handle === s.handle)}));
  for (const eintrag of zuordnung) {
    if (!eintrag.zeile) eintrag.zeile = nimm(() => true);
  }
  const aenderungen = [
    ...zuordnung
      .filter(({s, zeile}) => zeile.handle !== s.handle || zeile.quantity !== s.quantity)
      .map(({s, zeile}) => ({id: zeile.id, merchandiseId: s.variante.id, quantity: s.quantity})),
    ...frei.map((z) => ({id: z.id, quantity: 0})),
  ];
  if (!aenderungen.length) return null;
  zaehle(messung, 'mutationen');
  const r = await cart.updateLines(aenderungen, {cartId});
  if (gescheitert(r)) {
    warnen(
      `Set direkt gescheitert: ${JSON.stringify(r?.errors || r?.userErrors || [])} - ` +
        'Weg über die Einzelpackungen',
    );
    return {r: null, zeilen: await zeilenLesen(storefront, cartId, messung)};
  }
  return {r, zeilen: await zeilenNach(storefront, r, messung)};
}

/**
 * @param {{cart: any, storefront: any, env?: Record<string, string>,
 *   action: string, result: any, codeWirkt?: boolean, direkt?: boolean,
 *   aktion?: boolean, geaendert?: Array<{id?: string}>, messung?: object}} args
 *   action: Zeilen-Aktion oder DiscountCodesUpdate.
 *   codeWirkt: Eine Code-Aktion wirkt nur damit, siehe kakaoCodeAktionWirkt.
 *   direkt: Weg 3 (Festbetrag-Anker in einer Mutation), nur auf Wunsch.
 *   aktion: ein Aktionsrabatt auf der Einzelpackung läuft (Kopf der Datei).
 *   geaendert: die Zeilen der Kundenaktion, nur während der Aktion gelesen. Fehlt
 *   es bei LinesAdd (Permalink, Kasse), gilt jede Zeile als gerade gelegt.
 *   messung: zählt Mutationen und Abfragen dieses Schritts mit.
 */
export async function legeKakaoSetZeile({
  cart,
  storefront,
  env,
  action,
  result,
  codeWirkt = false,
  direkt = false,
  aktion = false,
  geaendert,
  messung,
}) {
  const cartId = result?.cart?.id;
  if (!cartId || !storefront || aus(env)) return result;
  const codeAktion = action === CartForm.ACTIONS.DiscountCodesUpdate;
  if (!ZEILEN_AKTIONEN.has(action) && !(codeAktion && codeWirkt)) return result;

  let neu = result;
  try {
    const sicher = aktion === true ? zweimal : (tu) => tu();
    const lies = () => sicher(() => korbLesen(storefront, cartId, messung));
    const korb = await sicher(() => korbNach(storefront, result, messung));
    let {zeilen} = korb;
    let einzelweg = einzelwegCodes(korb.codes).length > 0;
    const mitCode = korb.codes.some((c) => c?.code);
    // Aktion, gemischt ab 4 Packungen: true, wenn der Warenkorb so fertig ist.
    const teile = async () => {
      if (aktion !== true) return false;
      const geteilt = await geteiltLegen({
        cart,
        storefront,
        cartId,
        zeilen,
        mitCode,
        messung,
      });
      neu = geteilt.r ?? neu;
      if (geteilt.r && !geteilt.liegt) {
        zeilen = await zweimal(() => zeilenNach(storefront, neu, messung));
      }
      return geteilt.liegt;
    };
    if (!einzelweg && (await teile())) return neu;
    let plan = einzelweg ? nurEinzelform(zeilen) : kakaoZeilenPlan(zeilen);
    if (einzelweg && !plan && !einzelwegGilt(korb.codes)) {
      einzelweg = false;
      if (await teile()) return neu;
      plan = kakaoZeilenPlan(zeilen);
    }
    // Aktion: steht die Normalform schon als Set ab 4 Packungen, geht auch es
    // über die Einzelpackungen. Verglichen wird, was der Warenkorb kostet. Mit
    // Code hängt das auch an der übrigen Ware, also bei jeder Zeilen-Aktion.
    let liegend;
    const beruehrt = liegtSet(zeilen, codeAktion ? null : geaendert || []);
    // Gerade gelegt hat es noch keine id in `geaendert`, nur seine Variante.
    const gelegt =
      action === CartForm.ACTIONS.LinesAdd &&
      liegtSet(
        zeilen,
        geaendert && zeilen.filter((z) => geaendert.some((g) => g?.merchandiseId === z.varianteId)),
      );
    if (!plan && aktion === true && (beruehrt || gelegt || (mitCode && liegtSet(zeilen)))) {
      // Kann das Set billiger sein, muss es auflösbar sein, sonst käme es nicht
      // zurück. Ohne Code, ab 4 Packungen und mit höchstens 1 Create ist es das nie.
      if (mitCode || klein(zeilen) || kakaoGeteiltPlan(zeilen)) {
        const sets = await mitVarianten(storefront, kakaoVon(zeilen), messung);
        if (!sets.every((z) => z.variante)) return neu;
      }
      liegend = await lies();
      plan = nurEinzelform(zeilen);
    }
    if (!plan) return neu;
    // Gemessen: um wie viel ist der Warenkorb mit dem Set teurer?
    let mehrCent;

    // Weg 3: steht der Festbetrag-Anker fest, die Soll-Zeilen gleich an Ort.
    const umweg = plan.einzelform.length || plan.entfernen.length || plan.hinzu.length;
    if (direkt === true && !aktion && !direktAus(env) && plan.kandidat && umweg) {
      const d = await normalformDirekt({
        cart,
        storefront,
        cartId,
        zeilen,
        kandidat: plan.kandidat,
        messung,
      });
      if (d) {
        if (d.r) neu = d.r;
        zeilen = d.zeilen;
        plan = kakaoZeilenPlan(zeilen);
        if (!plan) return neu;
      }
    }

    // Schritt 1: die Einzelpackungen (einzelformLegen).
    if (plan.einzelform.length || plan.entfernen.length || plan.hinzu.length) {
      const s1 = await einzelformLegen({cart, storefront, cartId, zeilen, plan, messung});
      neu = s1.r ?? neu;
      if (!s1.ok && liegend) {
        // Aktion: liegt das Set noch, genau ein zweiter Versuch, frisch gelesen.
        zeilen = (await lies()).zeilen;
        const nochmal = liegtSet(zeilen) && nurEinzelform(zeilen);
        if (!nochmal) return neu;
        const s2 = await einzelformLegen({cart, storefront, cartId, zeilen, plan: nochmal, messung});
        neu = s2.r ?? neu;
        s1.ok = s2.ok;
      }
      if (!s1.ok) return neu;
      if (einzelweg) {
        const danach = await sicher(() => korbNach(storefront, neu, messung));
        if (einzelwegGilt(danach.codes)) return neu;
        zeilen = danach.zeilen;
        if (await teile()) return neu;
        plan = kakaoZeilenPlan(zeilen);
        if (!plan?.kandidat) return neu;
      } else if (liegend) {
        const einzeln = await lies();
        mehrCent = liegend.summeCent - einzeln.summeCent;
        zeilen = einzeln.zeilen;
        plan = kakaoZeilenPlan(zeilen);
        if (!plan?.kandidat) return neu;
      } else {
        if (!plan.kandidat) return neu;
        zeilen = await sicher(() => zeilenNach(storefront, neu, messung));
      }
    }

    // Schritt 2: die Einzelzeile(n) auf die Set-Zeile(n) umlegen, wenn das
    // nicht teurer und nicht billiger ist.
    const {kandidat} = plan;
    const einzelZeilen = kandidat.einzel.map((e) =>
      zeilen.find((z) => z.handle === e.handle && z.quantity === e.packungen),
    );
    if (einzelZeilen.some((z) => !z)) {
      warnen(`Einzelzeile fehlt nach Schritt 1 - Einzelpackung bleibt`);
      return neu;
    }
    const waehrung = einzelZeilen[0].waehrung;
    const sets = [];
    for (const s of kandidat.sets) {
      const v = await variante(storefront, s.handle, messung);
      if (!v?.availableForSale) {
        warnen(`${s.handle} nicht verfügbar - Einzelpackung bleibt`);
        return neu;
      }
      sets.push({...s, variante: v});
    }
    const setCent = sets.reduce(
      (summe, s) =>
        summe + Math.round(Number.parseFloat(s.variante.price?.amount) * 100) * s.quantity,
      0,
    );
    const zeileCent = Math.round(
      einzelZeilen.reduce((summe, z) => summe + z.vorCode, 0) * 100,
    );
    const benannt = sets.map((s) => `${s.handle} x${s.quantity}`).join(' + ');
    const festbetrag = kakaoFestbetragGetroffen({
      land: storefront.i18n?.country,
      waehrung,
      brutto: istBrutto(),
      sets: sets.map((s) => ({
        packungen: (s.je?.awake || 0) + (s.je?.create || 0),
        je: s.je,
        cent: Math.round(Number.parseFloat(s.variante.price?.amount) * 100),
      })),
    });
    const waehrungGleich =
      sets.every((s) => s.variante.price?.currencyCode === waehrung) &&
      einzelZeilen.every((z) => z.waehrung === waehrung);
    const angaben = waehrungGleich
      ? {
          packungen: kandidat.packungen,
          je: kandidat.je,
          gemischt: kandidat.gemischt,
          setCent,
          zeileCent,
          einzelZeilen: einzelZeilen.length,
          umgerechnet: UMRECHNUNGS_LAENDER.includes(
            String(storefront.i18n?.country || '').toUpperCase(),
          ),
          setStueck: sets.reduce((summe, s) => summe + s.quantity, 0),
          festbetrag,
          aktion,
          mitCode,
          mehrCent,
          sortenSetCent:
            kandidat.gemischt && kandidat.packungen < SET_GROESSE_MIN
              ? await sortenSetUntergrenzeCent(storefront, kandidat.packungen, waehrung, messung)
              : undefined,
        }
      : null;
    let schutz = angaben ? aktionsSchutz(angaben) : {ok: false, grund: 'waehrung'};
    // Ein Set, dessen Menge der Kunde nicht geändert hat, kommt zurück, wenn es
    // nicht teurer ist, auch wo der Preisschutz es nicht neu legen würde
    // (umgerechnete Preise). Galt auf ihm ein Code, dann auch nach einer Änderung,
    // und mit 2 oder 3 Packungen immer (USD: 1+1 im Set 139, einzeln 148).
    const lagSchon =
      !beruehrt ||
      kandidat.packungen < SET_GROESSE_MIN ||
      liegend?.codes.some((c) => c.applicable);
    if (lagSchon && mehrCent <= 0) schutz = {ok: true, grund: 'lag_schon'};
    if (!schutz.ok) {
      warnen(
        `${benannt} ${setCent / 100} gegen Einzelzeile ${zeileCent / 100} ${waehrung} - ` +
          `Einzelpackung bleibt (${schutz.grund})`,
      );
      return neu;
    }

    // Zieht der Code auf dem Set wirklich ab? Das zeigt nur die Summe davor
    // und danach (Kopf der Datei). Beim liegenden Set ist sie schon gemessen.
    // Ist die Einzelpackung nicht zu haben, gäbe es keinen Rückweg: kein Versuch.
    if (aktion === true && mitCode) {
      const messen = mehrCent === undefined;
      let einzeln = einzelZeilen;
      if (messen && liegtSet(sets)) {
        einzeln = await mitVarianten(storefront, einzeln, messung);
        if (!einzeln.every((z) => z.variante?.availableForSale)) return neu;
      }
      const lege = async (kakao, soll) => {
        const u = await zeilenUmlegen({cart, storefront, cartId, kakao, soll, messung});
        neu = u.r ?? neu;
        return u.ok;
      };
      const davorCent = messen ? (await lies()).summeCent : undefined;
      if (!(await lege(einzeln, sets)) || !messen) return neu;
      const danach = await lies();
      const mehr = danach.summeCent - davorCent;
      if (!aktionsSchutz({...angaben, mehrCent: mehr}).ok) {
        warnen(`${benannt}: Code zieht nicht ab, ${mehr / 100} ${waehrung} teurer - Einzelpackung`);
        await lege(kakaoVon(danach.zeilen), await mitVarianten(storefront, einzeln, messung));
      }
      return neu;
    }

    // Einzelzeile i wird an Ort Set-Zeile i; übrige Einzelzeilen fallen weg,
    // übrige Set-Zeilen werden vorher angelegt.
    const anOrt = sets.slice(0, einzelZeilen.length);
    const extra = sets.slice(einzelZeilen.length);
    if (extra.length) {
      zaehle(messung, 'mutationen');
      const r = await cart.addLines(
        extra.map((s) => ({merchandiseId: s.variante.id, quantity: s.quantity})),
        {cartId},
      );
      if (gescheitert(r)) {
        warnen(`Set-Zeile anlegen gescheitert: ${JSON.stringify(r?.errors || r?.userErrors || [])}`);
        return neu;
      }
    }
    zaehle(messung, 'mutationen');
    const r = await cart.updateLines(
      [
        ...anOrt.map((s, i) => ({
          id: einzelZeilen[i].id,
          merchandiseId: s.variante.id,
          quantity: s.quantity,
        })),
        ...einzelZeilen.slice(anOrt.length).map((z) => ({id: z.id, quantity: 0})),
      ],
      {cartId},
    );
    if (gescheitert(r)) {
      warnen(`Set-Tausch gescheitert: ${JSON.stringify(r?.errors || r?.userErrors || [])}`);
      if (extra.length) {
        // Die vorher angelegten Set-Zeilen wieder heraus: sonst lägen deren
        // Packungen zusätzlich zu den Einzelzeilen im Warenkorb.
        const nachher = await zeilenLesen(storefront, cartId, messung);
        const extraHandles = new Set(extra.map((s) => s.handle));
        const weg = nachher.filter((z) => extraHandles.has(z.handle));
        if (weg.length) {
          zaehle(messung, 'mutationen');
          const z = await cart.updateLines(
            weg.map((x) => ({id: x.id, quantity: 0})),
            {cartId},
          );
          if (z?.cart && !z?.errors?.length) return z;
        }
        warnen('Rückbau der angelegten Set-Zeilen gescheitert');
      }
      return neu;
    }
    return r;
  } catch (e) {
    warnen(`Lesefehler, Warenkorb unverändert: ${e?.message || e}`);
    return neu;
  }
}

/**
 * Vor der Kasse: hat der Kunde seinen Warenkorb vor dem Beginn oder Ende der
 * Aktion zuletzt angefasst, liegt noch die andere Form: vorher ein Set mit Awake
 * (4 Awake 213 statt 156 €), nachher die geteilte (2+2 244 statt 213 €) oder
 * mit Code die Einzelpackungen (212,80 statt 202,35 €). Dann läuft der
 * Set-Schritt noch einmal, sonst passiert nichts, auch keine Abfrage. Ein Set
 * mit Awake misst er auch mit geltendem Code: ob es so gemessen wurde oder noch
 * von vor der Aktion liegt (202,35 statt 156 €), sieht man ihm nicht an.
 * @param {{cart: any, storefront: any, env?: Record<string, string>, korb: any,
 *   aktion: boolean}} args  korb: der gelesene Warenkorb
 */
export async function kakaoVorDerKasse({cart, storefront, env, korb, aktion}) {
  const zeilen = (korb?.lines?.nodes || []).map(zeileAusKnoten);
  const codes = korb?.discountCodes || [];
  const plan = kakaoGeteiltPlan(zeilen);
  const geteilt = Boolean(plan) && gleicheForm(plan.kakao, plan.soll);
  const kandidat = aktion ? null : kakaoZeilenPlan(zeilen)?.kandidat;
  const stimmt = aktion
    ? geteilt || (!plan && !liegtSet(zeilen))
    : !geteilt &&
      !kandidat?.je.awake &&
      !(kandidat?.packungen >= SET_GROESSE_MIN && codes.length);
  if (stimmt) return;
  await legeKakaoSetZeile({
    cart,
    storefront,
    env,
    action: CartForm.ACTIONS.LinesAdd,
    result: {cart: {id: korb.id}},
    aktion,
  });
}

/**
 * Der Stepper einer Set-Zeile rechnet in PACKUNGEN, nicht in Sets: "+" auf
 * dem 3er-Set bedeutet 4 Packungen, nicht zwei 3er-Sets. CartLineItem schickt
 * deshalb `kakaoPackungen` {lineId, handle, packungen} und zeigt die Packungen
 * der ganzen Zeile (Set-Größe x Zeilenmenge, ab 8 Packungen z.B. Set 3+2 x4
 * = 20). Hier wird daraus die Zusammensetzung der Zeile mit der neuen
 * Packungszahl, und legeKakaoSetZeile() stellt danach die Normalform her.
 *
 * DER WEG GEHT IMMER ÜBER DIE EINZELPACKUNGEN (seit 2026-09-30, s03): die
 * Zeile trägt die Sorte mit mehr Packungen (bei Gleichstand Awake), die
 * andere Sorte wird vorher als eigene Zeile angelegt — dafür braucht es den
 * `cart`-Handler. Erst die Normalform legt daraus wieder Sets, und nur dort
 * sitzt der Preisschutz. Ein direkter Sprung auf ein Set würde ihn umgehen
 * (in CHF ist das 4er-Set teurer als der Einzelweg). Fehlt der Handler oder
 * scheitert das Anlegen, bleibt die Zeile, wie sie ist (keine Packung geht
 * still verloren). Die eine Ausnahme ist kakaoStepperDirekt (unten): beim
 * Festbetrag-Anker umgeht der Sprung nichts.
 *
 * @param {{storefront: any, inputs: any, cart?: any, messung?: object}} args
 */
/**
 * Ist die Stepper-Zeile eine BF-Deal-Zeile? Dann die neue Set-Menge, sonst null.
 * Liest den Warenkorb nur, wenn ein Stepper auf einer Set-Zeile kommt; jeder
 * Lesefehler heißt null (dann der bisherige Weg).
 */
async function bfDealSetMenge({storefront, cart, wunsch, eigene, messung}) {
  // Der Warenkorb (CartLineItem) zählt Packungen und kennt das BF-Merkmal
  // nicht; darum liest der Server die Zeile. Kosten: eine Abfrage (gemessen
  // 0,10 bis 0,15 s) je Stepper-Klick auf einer Set-Zeile, nur dort.
  const art = kakaoSetArt(wunsch?.handle);
  const cartId = cart?.getCartId?.();
  if (!art || !cartId || !storefront?.query) return null;
  let knoten;
  try {
    zaehle(messung, 'abfragen');
    const {cart: korb} = await storefront.query(ZEILEN_QUERY, {
      variables: {cartId},
      cache: storefront.CacheNone(),
    });
    knoten = (korb?.lines?.nodes || []).find((z) => z.id === wunsch.lineId);
  } catch (fehler) {
    warnen(`BF-Prüfung am Stepper nicht lesbar: ${fehler?.message || fehler}`);
    return null;
  }
  if (!knoten || !istBfDealKnoten(knoten)) return null;
  const menge = Math.max(1, Number.parseInt(eigene?.quantity ?? knoten.quantity, 10) || 1);
  const wunschPackungen = Number.parseInt(wunsch.packungen, 10);
  if (!Number.isFinite(wunschPackungen)) return null;
  const jetzt = art.packungen * menge;
  const sets =
    wunschPackungen >= jetzt
      ? Math.ceil(wunschPackungen / art.packungen)
      : Math.floor(wunschPackungen / art.packungen);
  return Math.max(1, sets);
}

export async function kakaoPackungenEingabe({storefront, inputs, cart, messung}) {
  const zeilen = Array.isArray(inputs?.lines) ? inputs.lines : [];
  const wunsch = inputs?.kakaoPackungen;
  if (!wunsch || typeof wunsch !== 'object' || !storefront) return zeilen;
  // Zeilenmenge: das Formular schickt die Zeile mit ihrer aktuellen Menge mit.
  const eigene = zeilen.find((z) => z.id === wunsch.lineId);
  // BF-Deal-Set: ein Stepper-Klick ist ein ganzes Set (Notbahn 20261119).
  // Der Browser schickt Packungen; daraus wird die Set-Menge in Richtung des
  // Klicks, die Zeile bleibt dasselbe Set mit dem BF-Code.
  const bfSets = await bfDealSetMenge({storefront, cart, wunsch, eigene, messung});
  if (bfSets) {
    return [
      ...zeilen.filter((z) => z.id !== wunsch.lineId),
      {id: wunsch.lineId, quantity: bfSets},
    ];
  }
  const ziel = wunsch.lineId
    ? stepperEinzelZeilen(
        wunsch.handle,
        eigene?.quantity,
        Number.parseInt(wunsch.packungen, 10),
      )
    : null;
  if (!ziel) return zeilen;
  const {handle, quantity: menge} = ziel.zeile;
  const {dazu} = ziel;
  const v = await variante(storefront, handle, messung);
  if (!v) {
    warnen(`${handle} nicht auflösbar - Stepper ohne Wirkung`);
    return zeilen;
  }
  if (dazu) {
    const w = await variante(storefront, dazu.handle, messung);
    if (w && cart) zaehle(messung, 'mutationen');
    const r = w && cart
      ? await cart.addLines([{merchandiseId: w.id, quantity: dazu.quantity}])
      : null;
    if (!r?.cart || r?.errors?.length) {
      warnen(`${dazu.handle} nicht anlegbar - Stepper ohne Wirkung`);
      return zeilen;
    }
  }
  return [
    ...zeilen.filter((z) => z.id !== wunsch.lineId),
    {id: wunsch.lineId, merchandiseId: v.id, quantity: menge},
  ];
}

/**
 * Weg 3 am Stepper einer Set-Zeile: steht das Ziel vor der Mutation fest und
 * entscheidet der Festbetrag-Anker, schreibt der Stepper das Set in DIESELBE
 * Mutation. Der Umweg über die Einzelpackungen kostete dort zwei Mutationen
 * und bis zu drei Abfragen und endete beim selben Set.
 *
 * Das Ziel ist die Normalform der neuen Zusammensetzung (kakaoSollZeilen),
 * angewandt nur, wenn sie EINE Zeile ist (bis 7 Packungen, ab 8 nur gleiche
 * Sets). Danach wird an der Antwort geprüft: dieselbe Zeile trägt das Set in
 * der Menge, und der Warenkorb rechnet in der Währung der Set-Variante.
 * Weitere Kakao-Zeilen daneben ordnet legeKakaoSetZeile danach wie bisher.
 *
 * null heißt: nicht anwendbar oder nicht so gelandet, der Aufrufer nimmt den
 * klassischen Weg (kakaoPackungenEingabe). Lief die Mutation schon, legt der
 * klassische Weg dieselbe Zeile wieder auf die Einzelpackungen, und die
 * Normalform entscheidet wie bisher.
 *
 * @param {{storefront: any, inputs: any, cart: any,
 *   env?: Record<string, string>, aktion?: boolean, messung?: object}} args
 */
export async function kakaoStepperDirekt({storefront, inputs, cart, env, aktion, messung}) {
  if (aktion || !cart || !storefront || aus(env) || direktAus(env)) return null;
  const wunsch = inputs?.kakaoPackungen;
  if (!wunsch || typeof wunsch !== 'object' || !wunsch.lineId) return null;
  // So schickt es der Stepper: genau seine Zeile, mit ihrer aktuellen Menge.
  const zeilen = Array.isArray(inputs?.lines) ? inputs.lines : [];
  if (zeilen.length !== 1 || zeilen[0]?.id !== wunsch.lineId) return null;
  const art = kakaoSetArt(wunsch.handle);
  const packungen = Number.parseInt(wunsch.packungen, 10);
  if (!art || !(packungen >= SET_GROESSE_MIN && packungen <= KAKAO_NORMALFORM_MAX)) {
    return null;
  }
  // Dieselbe Rechnung wie stepperEinzelZeilen, nur ohne den Umweg.
  const menge = Math.max(1, Number.parseInt(zeilen[0].quantity, 10) || 1);
  const je = stepperZusammensetzung(
    {awake: art.je.awake * menge, create: art.je.create * menge},
    packungen,
  );
  const soll = kakaoSollZeilen(je);
  if (!soll || soll.length !== 1) return null;
  const set = {...soll[0], variante: await variante(storefront, soll[0].handle, messung)};
  const waehrung = set.variante?.price?.currencyCode;
  const anker = festbetragEntscheidet({
    storefront,
    packungen: je.awake + je.create,
    waehrung,
    sets: [set],
  });
  if (!anker) return null;

  zaehle(messung, 'mutationen');
  const r = await cart.updateLines([
    {id: wunsch.lineId, merchandiseId: set.variante.id, quantity: set.quantity},
  ]);
  if (gescheitert(r)) {
    warnen(
      `Stepper direkt gescheitert: ${JSON.stringify(r?.errors || r?.userErrors || [])} - ` +
        'Weg über die Einzelpackungen',
    );
    return null;
  }
  let nachher = null;
  try {
    nachher = await zeilenNach(storefront, r, messung);
  } catch {
    nachher = null;
  }
  const kakao = (nachher || []).filter((z) => KAKAO_ZEILEN[z.handle]);
  const zeile = kakao.find((z) => z.id === wunsch.lineId);
  const gelandet =
    zeile &&
    zeile.handle === set.handle &&
    zeile.quantity === set.quantity &&
    kakao.every((z) => z.waehrung === waehrung);
  if (!gelandet) {
    warnen(
      `Stepper direkt: ${set.handle} x${set.quantity} nicht so im Warenkorb ` +
        `(${waehrung}) - Weg über die Einzelpackungen`,
    );
    return null;
  }
  return r;
}
