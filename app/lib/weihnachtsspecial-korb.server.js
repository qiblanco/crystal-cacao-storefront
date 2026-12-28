import {
  KAKAO_ZEILEN,
  SET_GROESSE_MIN,
  kakaoSetArt,
  kakaoZeilenPlan,
} from '~/lib/kakao-set-zeile';
import {istBfDealKnoten} from '~/lib/kakao-set-zeile.server';
import {weihnachtsspecialZeitAktiv} from '~/lib/weihnachtsspecial';

/*
 * WEIHNACHTSSPECIAL AUF DER SET-SEITE — laden-eigen, endet mit dem Special.
 *
 * „Jede Awake-Tüte 39 €, auch in den 2er/3er-Packs und gemischten Sets, Create
 * zum normalen Paketpreis" (Elina EL-20261219-5fdfd224). Der Shopify-Rabatt
 * hängt an der Einzelpackung. Wer ein Set-Produkt direkt von seiner Seite in
 * den Warenkorb legte, zahlte darum den Setpreis: 1 Awake + 1 Create 122 statt
 * 115 € (gemessen 28.12.2026). legeKakaoSetZeile greift dort nicht ein, weil das
 * Set schon die Normalform ist.
 *
 * Hier wird KEIN Preis gerechnet: das eben gelegte Set geht auf seine
 * Einzelpackungen (Schritt 1 von kakaoZeilenPlan), und Shopify sagt, was der
 * ganze Warenkorb davor und danach kostet. Ist er nicht billiger, liegt das Set
 * wieder (mit einem Code auf dem Set oder auf anderer Ware kann es das
 * billigere sein; 1 Awake + 2 Create kostet beides 159 €). Danach entscheidet
 * legeKakaoSetZeile wie sonst auch.
 *
 * NUR BIS 3 PACKUNGEN: ab 4 wartet der Aktionspreis auf Elinas Ja
 * (AO-294F5FE7, PR #1862 in qiblanco). Nach ihrem Ja MAX_PACKUNGEN auf 7 setzen,
 * zusammen mit crystal-routen.patch.
 *
 * Außerhalb der Laufzeit geschieht nichts, auch keine Abfrage. Rückweg sofort:
 * Commit zurücknehmen, bin/bau-nachzieher --jetzt.
 */
const MAX_PACKUNGEN = SET_GROESSE_MIN - 1;

// Neben einer unbekannten Kakao-Zeile plant kakaoZeilenPlan nur die
// Einzelpackungen und kein Set (wie NUR_SCHRITT_1 in kakao-set-zeile.server.js).
const NUR_EINZELN = {handle: 'crystal-cacao-einzelweg'};

const KORB_QUERY = `
  query WeihnachtsspecialKorb($cartId: ID!) {
    cart(id: $cartId) {
      cost {
        totalAmount {
          amount
        }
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
        }
      }
    }
  }
`;

const VARIANTE_QUERY = `
  query WeihnachtsspecialEinzelpackung(
    $handle: String!
    $country: CountryCode
    $language: LanguageCode
  ) @inContext(country: $country, language: $language) {
    product(handle: $handle) {
      selectedOrFirstAvailableVariant {
        id
        availableForSale
      }
    }
  }
`;

async function korbLesen(storefront, cartId) {
  const {cart} = await storefront.query(KORB_QUERY, {
    variables: {cartId},
    cache: storefront.CacheNone(),
  });
  const cent = Math.round(Number.parseFloat(cart?.cost?.totalAmount?.amount) * 100);
  if (!Number.isFinite(cent)) throw new Error('Warenkorb ohne Summe');
  const zeilen = cart.lines.nodes.map((z) => {
    const handle = z.merchandise?.product?.handle;
    return {
      id: z.id,
      quantity: z.quantity,
      variante: z.merchandise?.id,
      attributes: z.attributes || [],
      // BF-Deal-Zeilen bleiben unberührt, wie in kakao-set-zeile.server.js.
      handle: istBfDealKnoten(z) ? `bf-deal:${handle}` : handle,
    };
  });
  return {cent, zeilen};
}

async function einzelVariante(storefront, handle) {
  const {product} = await storefront.query(VARIANTE_QUERY, {
    variables: {handle},
    cache: storefront.CacheShort(),
  });
  const v = product?.selectedOrFirstAvailableVariant;
  if (!v?.id || !v.availableForSale) throw new Error(`${handle} nicht verfügbar`);
  return v.id;
}

function geprueft(r) {
  if (!r?.cart || r.errors?.length || r.userErrors?.length) {
    throw new Error(JSON.stringify(r?.errors || r?.userErrors || 'keine Antwort'));
  }
  return r;
}

/** Legt das Set wieder hin, egal wie weit das Umlegen kam. */
async function setZurueck({cart, storefront, cartId, set}) {
  const {zeilen} = await korbLesen(storefront, cartId);
  const kakao = zeilen.filter((z) => KAKAO_ZEILEN[z.handle]);
  if (kakao.length === 1 && kakao[0].variante === set.variante) return null;
  const traeger = kakao.find((z) => z.id === set.id) || kakao[0];
  return geprueft(
    await cart.updateLines(
      kakao.map((z) =>
        z === traeger
          ? {id: z.id, merchandiseId: set.variante, quantity: set.quantity}
          : {id: z.id, quantity: 0},
      ),
      {cartId},
    ),
  );
}

/**
 * @param {{cart: any, storefront: any, env?: Record<string, string>,
 *   result: any, gelegt: Array<{merchandiseId: string}>}} args
 *   gelegt: die Zeilen der Kundenaktion. Ein Set, das schon lag, bleibt liegen.
 * @returns {Promise<any>} result oder die Antwort der letzten Mutation
 */
export async function setAlsEinzelpackungen({cart, storefront, env, result, gelegt}) {
  const cartId = result?.cart?.id;
  if (!weihnachtsspecialZeitAktiv() || !cartId || result.errors?.length) return result;
  if (String(env?.KAKAO_SET_ZEILE ?? '').toLowerCase() === 'off') return result;
  let set = null;
  try {
    const davor = await korbLesen(storefront, cartId);
    const treffer = davor.zeilen.find((z) => {
      const art = kakaoSetArt(z.handle);
      return (
        art?.je.awake > 0 &&
        art.packungen * z.quantity <= MAX_PACKUNGEN &&
        (gelegt || []).some((g) => g?.merchandiseId === z.variante)
      );
    });
    // Liegt noch anderer Kakao daneben, ordnet legeKakaoSetZeile ohnehin neu.
    if (!treffer || kakaoZeilenPlan(davor.zeilen)) return result;
    const plan = kakaoZeilenPlan([...davor.zeilen, NUR_EINZELN]);
    if (!plan) return result;
    const einzeln = await Promise.all(
      [...plan.einzelform, ...plan.hinzu].map(async ({id, handle, quantity}) => ({
        ...(id ? {id} : {attributes: treffer.attributes}),
        merchandiseId: await einzelVariante(storefront, handle),
        quantity,
      })),
    );

    set = treffer;
    let r = geprueft(await cart.updateLines(einzeln.filter((z) => z.id), {cartId}));
    const neue = einzeln.filter((z) => !z.id);
    if (neue.length) r = geprueft(await cart.addLines(neue, {cartId}));
    const danach = await korbLesen(storefront, cartId);
    if (danach.cent < davor.cent) return r;
  } catch (e) {
    console.warn(`[weihnachtsspecial-korb] ${e?.message || e}`);
    if (!set) return result;
  }
  try {
    return (await setZurueck({cart, storefront, cartId, set})) || result;
  } catch (e) {
    console.warn(`[weihnachtsspecial-korb] Set nicht zurückgelegt: ${e?.message || e}`);
    return result;
  }
}
