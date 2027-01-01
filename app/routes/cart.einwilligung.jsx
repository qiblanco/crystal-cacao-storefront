import {persistAttributionOnCartResult} from '~/lib/cart-attribution.server';

/**
 * DIE WAHL IM EINWILLIGUNGSHINWEIS AN EINEN SCHON GEFÜLLTEN KORB SCHREIBEN
 * (Job 20261231-crystal-wahl-nach-dem-korb-an-bestellung-schreiben).
 *
 * Bis hierher schrieb nur eine Korb-Aktion den Stand. Wer erst den Korb füllte,
 * dann wählte und direkt zur Kasse ging, stand an der Bestellung ohne Antwort
 * (gemessen 31.12.2026: Ja wie Nein blieb `unknown`). Der Global Deutsch-Shop
 * schreibt am Kassenknopf (cart.attribution.jsx); hier ist der Knopf ein Link,
 * deshalb schreibt die Wahl selbst (app/components/WahlAnKorb.jsx).
 *
 * Gelesen werden nur die Cookies der Anfrage; was geschrieben wird, entscheidet
 * persistAttributionOnCartResult wie bei jeder Korb-Aktion: der Stand immer,
 * die Merkmale nur mit Zustimmung. Nach einem Widerruf bleiben früher mit
 * Zustimmung geschriebene Merkmale stehen, wie im Global Deutsch-Shop.
 * Ohne Korb passiert nichts. Antwort immer 204: niemand wartet darauf.
 *
 * @param {Route.ActionArgs}
 */
export async function action({request, context}) {
  const {cart, env} = context;
  try {
    const korb = cart.getCartId() ? await cart.get() : null;
    if (korb) {
      const {errors} = await persistAttributionOnCartResult({
        cart,
        request,
        env,
        result: {cart: korb},
      });
      if (errors?.length) console.error('[wahl-an-korb]', JSON.stringify(errors));
    }
  } catch (fehler) {
    console.error('[wahl-an-korb]', fehler?.message ?? fehler);
  }
  return new Response(null, {status: 204, headers: {'Cache-Control': 'no-store'}});
}

/** Zu lesen gibt es hier nichts. */
export function loader() {
  return new Response(null, {status: 405, headers: {Allow: 'POST'}});
}

/** @typedef {import('./+types/cart.einwilligung').Route} Route */
