import {
  createContext,
  startTransition,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {Analytics, getShopAnalytics, useNonce} from '@shopify/hydrogen';
import {
  Outlet,
  useRouteError,
  isRouteErrorResponse,
  Links,
  Meta,
  Scripts,
  ScrollRestoration,
  useRouteLoaderData,
  useLocation,
  Link,
} from 'react-router';
import favicon from '~/assets/favicon.svg';
import {HEADER_QUERY} from '~/lib/fragments';
import resetStyles from '~/styles/reset.css?url';
import appStyles from '~/styles/app.css?url';
import kakaoStyles from '~/styles/kakao-seiten.css?url';
import kakaoTiefeStyles from '~/styles/kakao-tiefe.css?url';
/* PREIS-SCHILDCHEN VARIANTE B (Christian 12.11.2026): byte-gleich zur Vorlage
 * qiblanco-storefront app/styles/preis-schild.css (dort global in root.jsx).
 * Traegt .qb-schild / .qb-schild--vorteil fuer CacaoPriceDisplay. */
import preisSchildStyles from '~/styles/preis-schild.css?url';
/* DER CSS-VERTRAG DER SWIPE-TABELLE — nachgezogen 2026-09-03 (s06).
 * app/components/reusables/SwipeTable.jsx kam als K1-Datei byte-gleich aus
 * der Vorlage herueber, ihr Stylesheet NICHT: app/styles/ fuehrte nur
 * reset/app/kakao-seiten. Ohne den Vertrag klippt `.qb-swipetab__vp` nicht,
 * und die 536 px breite Vergleichstabelle der Uebersichtsseite schob das
 * Dokument auf 569 px — gemessen bei 390 px UND 360 px Viewport, also
 * horizontaler Ueberlauf auf jedem Handy. Die Datei ist byte-gleich zur
 * DACH-Ausfertigung der Vorlage (sha256 d87e4046…), passend zur ebenfalls
 * byte-gleichen Komponente. */
import swipetabStyles from '~/styles/qb-swipetab.css?url';
import euGewaehrleistungStyles from '~/styles/eu-gewaehrleistung.css?url';
import einwilligungStyles from '~/styles/einwilligung.css?url';
import {EinstiegSeitenaufruf} from './components/EinstiegSeitenaufruf';
import {PageLayout} from './components/PageLayout';
import {MetaPixel} from './components/MetaPixel';
import {QpxCommerce} from './components/QpxCommerce';
import {UpPromoteTracking} from './components/UpPromoteTracking';
import {Einwilligungshinweis} from './components/Einwilligungshinweis';
import {WahlAnKorb} from './components/WahlAnKorb';
import {
  cookieAusHeader,
  leseEinwilligung,
  spracheFuer,
  motorFuer,
  wahlGilt,
} from '~/lib/einwilligung-schalter';
import {EINWILLIGUNG_FASSUNG, spracheGilt} from '~/lib/einwilligung-texte';
import {isQiblancoProductionHost} from '~/lib/checkout-tracking';
import {strictRegions} from '~/lib/consent-policy';
import {
  shopifyDarfTracken,
  useShopifyTrackingTor,
} from '~/lib/shopify-tracking-tor';
import {ABSENDER_MARKE, sorteZuPfad} from '~/lib/kakao-zone';
// Produktnamen-Umbruchschutz, byte-gleich zur Vorlage qiblanco (K1 im Manifest),
// Job 20261122-crystal-spiegel-umbruch-ccsp-r2-prio20.
import {starteUmbruchSchutz} from '~/components/reusables/produktnamen-umbruch';
import {
  preismodusStand,
  rootDatenGesehen,
  rootDatenZuAlt,
  setzePreismodus,
} from '~/lib/preismodus';
import '@fontsource-variable/open-sans';
import {ladeWeihnachtsKasse} from '~/lib/weihnachtsspecial';
import {korbNachAktion} from '~/lib/weihnachtsspecial-korb.server';

/**
 * Endpoint der COOKIELOSEN Basis-Ebene (qiblanco-qpx-basis.js).
 *
 * WARUM EINE KONSTANTE STATT NUR `env` (gemessen 2026-08-24, nicht vermutet):
 * die qiblanco-Vorlage rendert das Basis-Skript ausschliesslich bei gesetztem
 * `PUBLIC_QPX_BASIS_ENDPOINT`. Dieses Repo hat ZWEI Oxygen-Workflows, und der
 * aktive (`oxygen-deployment-1000172095.yml`, `on: [push]`) ruft
 * `npx shopify hydrogen deploy` OHNE `--env-file` — er injiziert also gar keine
 * PUBLIC_*-Variablen. Byte-gleich uebernommen waere der Beacon hier STUMM:
 * Build gruen, Seite laedt, Nenner tot. Exakt dieselbe Fehlerform, die
 * `checkout-tracking.js` oben fuer `TRACKING_PRODUCTION_HOSTS` beschreibt —
 * daher hier dieselbe Bauform: Konstante als Boden, `env` als Uebersteuerung.
 *
 * Der Wert ist am LIVE ausgelieferten qiblanco.com gemessen
 * (`data-qpx-basis-endpoint`), nicht aus einer Konfigdatei abgeschrieben.
 *
 * NAHT-NACHZUG 2026-11-06 (Vorlage #1316, 23295b1e): eigene Domain statt
 * sslip.io, wie auf beiden Global-Shops. Derselbe Receiver, Caddy fuehrt
 * qpx.dienst.qiblanco.com als zweiten Namen; der sslip-Name bleibt erreichbar.
 * Die Vorlage bildet dafuer die Workflow-Env beim Lesen ab
 * (components/reusables/dienst-domain.js). Hier traegt die Konstante, weil
 * dieser Laden keine PUBLIC_QPX_BASIS_ENDPOINT-Env bekommt; eine gesetzte Env
 * bleibt reine Uebersteuerung. Gleicher Host im CSP connect-src
 * (app/entry.server.jsx). Job 20261106-crystal-cacao-dienste-auf-eigene-domain-und-root-naht.
 */
const QPX_BASIS_ENDPOINT_DEFAULT = 'https://qpx.dienst.qiblanco.com/b';

/**
 * This is important to avoid re-fetching root queries on sub-navigations
 * @type {ShouldRevalidateFunction}
 */
/**
 * TITEL DER FEHLERSEITE (Befund H13, 13.10.2026): eine erfundene Adresse
 * antwortete 404 OHNE <title>. Die Fehlergrenze unten rendert ins Layout,
 * aber `<Meta />` nahm die Angaben nur von den Routen — und die Route, die
 * geworfen hat, liefert keine. Bei einem Fehler endet die Kette an dieser
 * Wurzel; ihre `meta` bekommt dann `error` und ist die einzige, die zaehlt.
 *
 * OHNE FEHLER GIBT SIE NICHTS ZURUECK: eine Route ohne eigene `meta` erbt die
 * der Eltern, und eine leere Liste ist genau der Zustand davor (die Wurzel
 * hatte keine `meta`). Kein Seitentitel einer normalen Seite aendert sich.
 * Dazu `noindex`: eine Fehlerseite gehoert nicht in den Index.
 *
 * @type {Route.MetaFunction}
 */
export const meta = ({error}) => {
  if (!error) return [];
  const status = isRouteErrorResponse(error) ? error.status : 500;
  return [
    {
      title:
        status === 404
          ? `Seite nicht gefunden | ${ABSENDER_MARKE}`
          : `Fehler | ${ABSENDER_MARKE}`,
    },
    {name: 'robots', content: 'noindex'},
  ];
};

export const shouldRevalidate = ({formMethod, currentUrl, nextUrl, actionResult}) => {
  // Befund C16: ist eine Warenkorb-Aktion an der Verbindung gescheitert
  // (clientAction in routes/cart.jsx), laedt die Seite nicht nach — sonst
  // traefe derselbe Netzausfall gleich die Wurzel-Daten.
  if (actionResult?.verbindungsfehler) return false;
  // PREISMODUS (s02 Grossjob 20260924-kasse-zeigt-bruttopreise-...): der
  // Client kennt den Modus nur aus den root-Daten. Ohne Altersdeckel rechnete
  // ein vor dem Kipp geöffneter Tab bei Client-Navigation mit dem alten Modus
  // weiter. Deshalb höchstens PREISMODUS_MAX_ALTER_MS alt, dann neu laden.
  if (rootDatenZuAlt()) return true;
  // revalidate when a mutation is performed e.g add to cart, login...
  if (formMethod && formMethod !== 'GET') return true;

  // revalidate when manually revalidating via useRevalidator
  if (currentUrl.toString() === nextUrl.toString()) return true;

  // Defaulting to no revalidation for root loader data to improve performance.
  // When using this feature, you risk your UI getting out of sync with your server.
  // Use with caution. If you are uncomfortable with this optimization, update the
  // line below to `return defaultShouldRevalidate` instead.
  // For more details see: https://remix.run/docs/en/main/route/should-revalidate
  return false;
};

/**
 * The main and reset stylesheets are added in the Layout component
 * to prevent a bug in development HMR updates.
 *
 * This avoids the "failed to execute 'insertBefore' on 'Node'" error
 * that occurs after editing and navigating to another page.
 *
 * It's a temporary fix until the issue is resolved.
 * https://github.com/remix-run/remix/issues/9242
 */
export function links() {
  return [
    {
      rel: 'preconnect',
      href: 'https://cdn.shopify.com',
    },
    {
      rel: 'preconnect',
      href: 'https://shop.app',
    },
    /* DAS ZEICHEN IM BROWSER-REITER — drei Zeilen, weil drei Leser fragen.
     *
     * ANLASS (Christian, 2026-09-08): "Und man sieht oben im Browser noch ein
     * Hydrogen-Logo." Die Vorgaengerdatei app/assets/favicon.svg war das
     * Zeichen des Geruests; sie ist durch eine Kakaobohne ersetzt, die aus
     * der Verpackung abgeleitet ist (Herkunft und Messwerte stehen in der
     * SVG-Datei selbst).
     *
     * WARUM NICHT NUR DIE SVG-ZEILE, DIE HIER VORHER ALLEIN STAND: sie deckt
     * den Reiter moderner Browser ab und sonst nichts. Am echten Rand
     * gemessen (2026-09-08, vor diesem Bau): /favicon.ico -> HTTP 404 und
     * /apple-touch-icon.png -> HTTP 404. Beide werden von Klienten OHNE
     * jeden Verweis im Markup angefragt — ein Browser ohne SVG-Reiter-
     * Unterstuetzung und iOS beim Ablegen auf dem Startbildschirm holen sie
     * blind von der Wurzel. Eine 404 dort ist kein Fehler im Log, sondern
     * ein leeres oder generisches Zeichen beim Menschen.
     *
     * Die Dateien liegen deshalb in public/ (wird als Wurzel ausgeliefert)
     * und nicht in app/assets/ (bekaeme einen Inhalts-Hash im Namen und
     * waere unter der festen Wurzel-Adresse gerade nicht auffindbar).
     */
    {rel: 'icon', type: 'image/svg+xml', href: favicon},
    {rel: 'icon', type: 'image/x-icon', href: '/favicon.ico', sizes: '48x48'},
    {rel: 'apple-touch-icon', href: '/apple-touch-icon.png', sizes: '180x180'},
  ];
}

/**
 * @param {Route.LoaderArgs} args
 */
export async function loader(args) {
  // Start fetching non-critical data without blocking time to first byte
  const deferredData = loadDeferredData(args);

  // Await the critical data required to render initial state of the page
  const criticalData = await loadCriticalData(args);

  const {storefront, env} = args.context;
  // WEIHNACHTSSPECIAL Awake international (Elina EL-20261220-10ceeacf, bis
  // 31.12.2026): Kassenbetrag einer Tuete im Markt des Besuchers. Im EUR-Markt
  // und nach der Laufzeit null ohne Abfrage; Fehler/Frist ebenfalls null.
  const weihnachtsKasse = await ladeWeihnachtsKasse(storefront);

  // EINWILLIGUNGS-MOTOR (Grossjob 20261022-GROSSJOB-cookiebot-abloesen-eigener-
  // einwilligungshinweis-qiblanco, s08; BAUVERTRAG Abschnitt 1). Dieselbe Weiche
  // wie im Global Deutsch-Shop: Query vor Sitzungs-Cookie vor Konstante
  // (app/lib/einwilligung-schalter.js). Seit 11.11.2026 gibt es nur noch den
  // Motor 'eigen': der Cookiebot-Zweig und ?qb_einwilligung=cookiebot sind
  // ausgebaut (Job 20261111-cookiebot-code-entfernen-drei-laeden-nach-7-stabilen-tagen).
  const cookieHeader = args.request.headers.get('Cookie') || '';
  const einwilligungsMotor = motorFuer(args.request.url, cookieHeader);
  const einwilligung =
    einwilligungsMotor.motor === 'eigen'
      ? {
          einwilligung: {
            motor: 'eigen',
            // Z11 s03 (Luecke 9): Sprache je Besucher nach Accept-Language, wie im Global Deutsch-Shop.
            sprache: spracheGilt(
              spracheFuer(
                new URL(args.request.url).pathname,
                args.request.headers.get('Accept-Language') || '',
              ),
            ),
            entschieden: wahlGilt(
              leseEinwilligung(cookieAusHeader(cookieHeader)),
              EINWILLIGUNG_FASSUNG,
            ),
            stempel: leseEinwilligung(cookieAusHeader(cookieHeader))?.stamp,
          },
        }
      : {};

  const antwort = {
    ...einwilligung,
    ...deferredData,
    ...criticalData,
    // --- Tracking-Naht (K3, ADR 0056). Alles env-gesteuert und fail-closed:
    // ohne gesetzte Variable laedt nichts, feuert nichts, und es entsteht
    // KEIN Halb-Zustand. Was hier fehlt, fehlt sichtbar (siehe env.d.ts).
    isProductionHost: isQiblancoProductionHost(args.request.url, env),
    // ADR 0056 Festlegung 4: CONSENT-BYPASS. Nur Vorschau, NIE Produktion.
    enableTrackingInPreview: env.PUBLIC_ENABLE_TRACKING_IN_PREVIEW === 'true',
    // Region-aware Consent (Spiegel fuer die Client-Skripte). Ohne
    // PUBLIC_CONSENT_STRICT_REGIONS bleibt clientseitig ALLES streng.
    buyerCountry: args.request.headers.get('oxygen-buyer-country') || '',
    consentStrictRegions: strictRegions(env).join(','),
    // First-Party-Pixel (qpx) — setzt _qpx_anon. Laedt nur mit Endpoint.
    qpxEndpoint: env.PUBLIC_QPX_ENDPOINT || '',
    // Cookielose BASIS-Ebene — der NENNER fuer den Mess-Abdeckungsgrad.
    // Setzt/liest nichts auf dem Endgeraet und fuehrt KEINEN Identitaets-
    // Schluessel; deshalb bewusst NICHT hinter dem Consent-Gate, sondern nur
    // hinter dem Produktions-Host-Gate (wie in der qiblanco-Vorlage).
    qpxBasisEndpoint:
      env.PUBLIC_QPX_BASIS_ENDPOINT || QPX_BASIS_ENDPOINT_DEFAULT,
    // Meta-Pixel: eigene Kennung fuer diese Domain, siehe MetaPixel.jsx.
    metaPixelId: env.PUBLIC_META_PIXEL_ID || '',
    // Hyros-Universal-Script: eigene Tag-Kennung, siehe qiblanco-tracker.js.
    hyrosTagUrl: env.PUBLIC_HYROS_TAG_URL || '',
    // PREISMODUS netto|brutto (s02, Grossjob 20260924-kasse-zeigt-brutto-
    // preise-wie-produktseite-prio10): gelesen in lib/context.js, hier nur an
    // den Client gereicht, damit die Hydration denselben Modus rechnet.
    preismodus: args.context.preismodus ?? preismodusStand(),
    // DAS AUFGELOESTE MARKT-LAND, EINMAL UND FUER ALLE ANZEIGEN (Naht-Nachzug
    // 2026-09-26 aus Vorlage c5941ee, #422). `resolveCountry` laeuft in
    // lib/context.js; ohne diese Zeile raet jede Preisanzeige den Markt aus
    // der WAEHRUNG und liegt in AT um drei Prozentpunkte zu niedrig (Kakao
    // 7 statt 10 %). Derselbe Wert, den die @inContext-Queries benutzen.
    marktLand: storefront.i18n.country,
    weihnachtsKasse,
    publicStoreDomain: env.PUBLIC_STORE_DOMAIN,
    shop: getShopAnalytics({
      storefront,
      publicStorefrontId: env.PUBLIC_STOREFRONT_ID,
    }),
    consent: {
      checkoutDomain: env.PUBLIC_CHECKOUT_DOMAIN,
      storefrontAccessToken: env.PUBLIC_STOREFRONT_API_TOKEN,
      withPrivacyBanner: false,
      // localize the privacy banner
      country: args.context.storefront.i18n.country,
      language: args.context.storefront.i18n.language,
    },
  };
  return antwort;
}

/**
 * Load data necessary for rendering content above the fold. This is the critical data
 * needed to render the page. If it's unavailable, the whole page should 400 or 500 error.
 * @param {Route.LoaderArgs}
 */
async function loadCriticalData({context}) {
  const {storefront} = context;

  const [header] = await Promise.all([
    // SORTIMENTS-ZAUN: ohne headerMenuHandle — das Fremdmenü `main-menu` wird
    // nicht mehr geholt (Begründung in app/lib/fragments.js).
    storefront.query(HEADER_QUERY, {
      cache: storefront.CacheLong(),
    }),
    // Add other queries here, so that they are loaded in parallel
  ]);

  return {header};
}

/**
 * Load data for rendering content below the fold. This data is deferred and will be
 * fetched after the initial page load. If it's unavailable, the page should still 200.
 * Make sure to not throw any errors here, as it will cause the page to 500.
 * @param {Route.LoaderArgs}
 */
function loadDeferredData({context}) {
  // SORTIMENTS-ZAUN: die Fußzeilen-Abfrage entfällt vollständig. Sie holte das
  // Shopify-Menü `footer` des Fremdshops samt Links auf checkout.qiblanco.com;
  // die Fußzeile rendert jetzt KAKAO_FUSSMENUE aus app/lib/kakao-zone.js.
  // `footer` bleibt als aufgelöstes null im Vertrag, damit PageLayout und
  // Footer unverändert weiterlaufen (beide warten ohnehin auf ein Promise).
  // `isLoggedIn` IST HIER AM 2026-09-09 ENTFALLEN, und nicht nur, weil
  // niemand es mehr liest. `customerAccount.isLoggedIn()` liefert ohne
  // Zugangsdaten fuer die Customer Account API ein Promise, das ABLEHNT
  // ("[h2:error:customerAccount] You do not have the valid credential").
  // Solange die Kopfzeile es in einem <Await> mit errorElement auffing, war
  // das folgenlos; ohne Leser waere daraus auf JEDER Seite eine unbehandelte
  // Ablehnung im gestreamten Antwortstrom geworden. Ein weggenommener
  // Verbraucher macht eine fehlerhafte Quelle nicht harmlos — er nimmt ihr
  // nur den Faenger.
  return {
    cart: korbNachAktion(context),
    footer: Promise.resolve(null),
  };
}

/**
 * @param {{children?: React.ReactNode}}
 */
export function Layout({children}) {
  const nonce = useNonce();
  /** @type {RootLoader} */
  const data = useRouteLoaderData('root');
  // Drittskripte laufen NUR auf einem konfigurierten Produktions-Host oder in
  // der ausdruecklich als Vorschau markierten Umgebung — nie "einfach so".
  const shouldLoadThirdPartyScripts =
    data?.isProductionHost || data?.enableTrackingInPreview;
  const isTrackingPreview =
    Boolean(data?.enableTrackingInPreview) && !data?.isProductionHost;
  // Motor 'eigen' (s08): eigener Hinweis + /qb-einwilligung.js. Unabhaengig vom
  // Produktions-Gate wie im Global Deutsch-Shop, damit Vorschau, Sicht-Tor und
  // Abnahme ihn sehen; die Tracker bleiben hinter shouldLoadThirdPartyScripts.
  const einwilligungEigen = data?.einwilligung?.motor === 'eigen';
  // Sorten-Kennung fuer die Farbschicht (Job …-prio6 s03). Die Zuordnung
  // Pfad->Sorte steht in app/lib/kakao-zone.js, die Farbe in
  // app/styles/kakao-seiten.css. Hier faellt nur zusammen, was beide wissen —
  // ohne eine Zeile in den K1-geschuetzten Produktrouten anzufassen.
  const {pathname} = useLocation();
  const ccSorte = sorteZuPfad(pathname);
  // Produktnamen und Zahl + Einheit nie trennen (geschützte Leerzeichen),
  // NAHT aus der Vorlage (qiblanco #1698 + Hydrations-Repair #1700): erst nach
  // der Hydration und nur an hydriertem Text, damit Server- und Client-Text
  // gleich bleiben. Grund hier: der Crystal-Spiegel auf qiblanco.com trägt
  // denselben Schutz und brach auf 390 px anders um (+26 px Höhe); mit dem
  // Schutz auf beiden Seiten bleibt er 1:1 (Christian 16.10.2026 und
  // 22.11.2026). Unbedingt, feste Stelle (Hook-Reihenfolge).
  // Rückweg: diese Zeile und den Import entfernen, bin/bau-nachzieher --jetzt.
  useEffect(() => starteUmbruchSchutz(document), []);
  // Client: den Preismodus des Servers übernehmen, BEVOR ein Kind rechnet.
  if (typeof window !== 'undefined' && data?.preismodus?.modus) {
    setzePreismodus(data.preismodus.modus, data.preismodus.quelle);
    rootDatenGesehen(data.preismodus);
  }

  return (
    <html
      lang="de"
      data-cc-sorte={ccSorte || undefined}
      data-qiblanco-tracking-preview={isTrackingPreview ? 'true' : undefined}
      // IMMER gesetzt, leer wenn kein Land bekannt (Loopback-Besuch, z. B. der ax41-Browser
      // ueber den KI-Kanal): das Attribut ist das Identitaetsmerkmal dieses Ladens fuer
      // storefront_messung; alle Leser lesen getAttribute(...) || '' und behandeln "" wie fehlend.
      data-qb-region={data?.buyerCountry ?? ''}
      data-qb-consent-strict={data?.consentStrictRegions || undefined}
      data-qb-preismodus={data?.preismodus?.modus || undefined}
      data-qb-preismodus-quelle={data?.preismodus?.quelle || undefined}
    >
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        {/*
          MASCHINENLESBARER NUTZUNGSVORBEHALT, sitewide (44b Abs. 3 UrhG).
          Job 20260910-crystal-cacao-hat-kein-impressum; Vorbild fuer die
          Platzierung ist dieselbe Zeile in app/root.jsx des Schwester-Ladens:
          eine sitewide Kopfzeile gehoert in dieses Layout, nicht in jede
          Route. Der gleichnamige HTTP-Header sitzt bei uns wie dort auf den
          beiden .well-known-Routen, NICHT auf "/" -- wer die Abdeckung am
          Header von "/" misst, meldet faelschlich "Vorbehalt weg". Die
          sitewide Traeger sind robots.txt, tdmrep.json und dieses meta.
        */}
        <meta name="tdm-reservation" content="1" />
        <link rel="stylesheet" href={resetStyles}></link>
        <link rel="stylesheet" href={appStyles}></link>
        <link rel="stylesheet" href={kakaoStyles}></link>
        <link rel="stylesheet" href={preisSchildStyles}></link>
        <link rel="stylesheet" href={kakaoTiefeStyles}></link>
        <link rel="stylesheet" href={swipetabStyles}></link>
        <link rel="stylesheet" href={euGewaehrleistungStyles}></link>
        {einwilligungEigen && (
          <link rel="stylesheet" href={einwilligungStyles}></link>
        )}
        {/*
          Motor 'eigen': die Cookiebot-Attrappe muss stehen, bevor ein Leser
          laeuft (qpx-Lader, Tracker, UpPromote, MetaPixel lesen window.Cookiebot
          und hoeren auf dessen Ereignisse) - deshalb das ERSTE defer-Skript.
          Kein Inline-Skript, kein Eingriff in fremde Knoten: Hydrations-neutral.
          Der Cookiebot-Lader und cookiebot-shopify-consent-sync.js sind seit
          11.11.2026 ausgebaut; die Bruecke zu Shopify.customerPrivacy steht in
          /qb-einwilligung.js.
        */}
        {einwilligungEigen && (
          <script
            src="/qb-einwilligung.js"
            nonce={nonce}
            defer
            suppressHydrationWarning
          />
        )}
        <Meta />
        <Links />
        {shouldLoadThirdPartyScripts && (
          <>
            <script
              src="/qiblanco-tracker.js"
              data-hyros-tag={data?.hyrosTagUrl || undefined}
              nonce={nonce}
              defer
              suppressHydrationWarning
            />
            {/*
              UpPromote-Basis: legt nur Queue + config an, lädt und sendet
              nichts. Das einwilligungspflichtige Nachladen von collect.js
              macht <UpPromoteTracking /> weiter unten. defer, damit die
              config-Aufrufe vor der Hydration in der Queue liegen.
            */}
            <script
              src="/crystal-cacao-uppromote-tracker.js"
              nonce={nonce}
              defer
              suppressHydrationWarning
            />
            {data?.qpxEndpoint ? (
              <script
                src="/qiblanco-qpx-loader.js"
                data-qpx-endpoint={data.qpxEndpoint}
                nonce={nonce}
                defer
                suppressHydrationWarning
              />
            ) : null}
            {data?.qpxBasisEndpoint ? (
              // Cookielose Basis-Ebene: BEWUSST direkt (nicht über den
              // Consent-Loader) — einwilligungsfrei, setzt nichts auf dem
              // Endgerät. Sie ist der NENNER, gegen den die consent-gegatete
              // Ebene gemessen wird; ohne sie ist der Abdeckungsgrad auf
              // crystal-cacao.com baulich unmessbar.
              <script
                src="/qiblanco-qpx-basis.js"
                data-qpx-basis-endpoint={data.qpxBasisEndpoint}
                nonce={nonce}
                defer
                suppressHydrationWarning
              />
            ) : null}
          </>
        )}
      </head>
      <body>
        {/* Erstes body-Kind (BAUVERTRAG Abschnitt 4): die Tastatur erreicht
            den Hinweis zuerst. Inhalt per dangerouslySetInnerHTML, React
            gleicht ihn nie ab. */}
        {einwilligungEigen && (
          <Einwilligungshinweis
            sprache={data.einwilligung.sprache}
            entschieden={data.einwilligung.entschieden}
          />
        )}
        {einwilligungEigen && <WahlAnKorb bekannt={data.einwilligung.stempel} />}
        {children}
        <ScrollRestoration nonce={nonce} />
        <Scripts nonce={nonce} />
      </body>
    </html>
  );
}

export default function App() {
  /** @type {RootLoader} */
  const data = useRouteLoaderData('root');

  if (!data) {
    return <Outlet />;
  }

  return (
    <AnalytikNachHydration data={data}>
      <Outlet />
    </AnalytikNachHydration>
  );
}

/**
 * React #421: Shopifys Analytik startet erst, wenn jede Suspense-Grenze der Hülle hydriert ist.
 *
 * Bauform und Herleitung wie in der Vorlage (qiblanco app/root.jsx, Komponente gleichen Namens;
 * homepage-bauer FEHLER-DB F-2372 und Nachträge). Übernommen ist die NAHT, nicht die Datei: diese
 * root.jsx ist K3 nach ADR 0056 und trägt eigene Tracking-Kinder.
 *
 * Hydrogens `Analytics.Provider` setzt `shop` und danach seine übrigen Zustände außerhalb jeder
 * Transition. Trifft das eine Grenze, die noch auf Warenkorb, Konto oder Fuß wartet, verwirft
 * React sie mit #421. `HuelleHydriert` wechselt in derselben Transition wie `hydriert` und markiert
 * alle Grenzen darunter; React committet `hydriert` deshalb erst, wenn sie hydriert sind, und erst
 * dann bekommt der Provider `shop`. Der Kontext braucht keinen Leser; ohne ihn ist der Fehler zurück.
 *
 * `seitengeruest` hält die Element-Identität von PageLayout fest, sonst bekämen die Grenzen frische
 * Props. `EinstiegSeitenaufruf` (byte-gleich zur Vorlage) reicht Shopify die Einstiegsseite nach, wenn
 * der Besucher vor dem Start der Analytik weiterklickt. Probe:
 * homepage-bauer/pruefungen/probe_r421_datenstrom.py und probe_einstieg_seitenaufruf.py. Rückweg: git revert dieses
 * Commits in beiden Bauen (Node-Bau und Oxygen-Zwilling), danach bin/bau-nachzieher --jetzt.
 */
const HuelleHydriert = createContext(false);

function AnalytikNachHydration({data, children}) {
  const [hydriert, setHydriert] = useState(false);

  useEffect(() => {
    startTransition(() => setHydriert(true));
  }, []);
  // Shopify-Analytik erst nach der Wahl, NAHT aus der Vorlage #1340/#1342
  // (fe861ffe, f7561187; Job 20261107-crystal-shopify-analytik-tor-einordnen-1340).
  // Ohne `shop` montiert der Provider ShopifyAnalytics nicht: weder
  // _shopify_analytics/_marketing noch _shopify_y/_s noch monorail vor der Wahl.
  // Die lib ist byte-gleich zur Vorlage; Begründung, Region-Regel und Rückweg
  // stehen dort. Den Server-Weg (Set-Cookie am Dokument, auf diesem Laden am
  // 2026-11-07 gemessen: 10 von 12 ungecachten Abrufen ohne Wahl) schließt
  // shopifyServerTorEinbauen in lib/context.js.
  const shopifyTor = useShopifyTrackingTor();
  // Neue Identität, sobald `tracken` wechselt: der Provider bewertet `publish`
  // nur dann neu, also gehen die Ansichten der Seite, auf der gewählt wurde,
  // einmal nach, statt verloren zu gehen (Vorlage, gemessen 2026-11-04).
  const torDaten = useMemo(() => ({}), [shopifyTor.tracken]);

  const seitengeruest = useMemo(
    () => <PageLayout {...data}>{children}</PageLayout>,
    [data, children],
  );

  return (
    <Analytics.Provider
      cart={data.cart}
      shop={hydriert && shopifyTor.montieren ? data.shop : null}
      consent={data.consent}
      canTrack={shopifyDarfTracken}
      customData={torDaten}
    >
      {/*
        EU-Gewaehrleistungs-Mitteilung (VO (EU) 2025/1960, anwendbar ab
        27.09.2026): HIER STEHT SEIT DEM 2026-09-08 BEWUSST NICHTS MEHR.

        Elina EL-20260901-3fb38a2a verbietet die Montage im globalen
        Seitengeruest und in der Footer-Komponente ausdruecklich -- die
        Mitteilung gehoert ausschliesslich dorthin, wo ein Produkt gekauft
        werden kann. Der Overlay-Baustein bringt seinen Provider seither
        SELBST mit (EuGewaehrleistungsHinweis in
        app/components/EuGewaehrleistungsLabel.jsx, hier K1 und byte-gleich
        zur Vorlage nachgezogen); auf dieser Storefront montiert ihn
        app/components/CacaoProductForm.jsx. Es gibt darum keine Stelle mehr,
        an der er global stehen muesste, und keine Route, die man vergessen
        kann.

        WARUM DIESE ZEILEN LOKAL ENTFERNT UND root.jsx NICHT BYTE-GLEICH AUS
        DER VORLAGE UEBERNOMMEN WURDE: root.jsx ist K3 nach ADR 0056
        (Festlegung 3). crystal fuehrt hier eine EIGENE Fassung mit eigener
        Hostliste; eine byte-gleiche Uebernahme schaltet ueber
        isQiblancoProductionHost das Tracking auf crystal-cacao.com still aus.
        Nachgezogen wird deshalb die NAHT (die Abmontage), nicht die Datei --
        genau wie am 2026-09-05 die Anmontage.

        HAETTE MAN NUR DIE K1-DATEI NACHGEZOGEN, stuenden hier zwei
        verschachtelte Provider und ein totes Overlay im Baum -- und die
        Anweisung eines Menschen waere auf dieser Storefront weiter verletzt.
        Die beiden Nachzuege sind EIN Vorgang, nicht zwei.
      */}
      <HuelleHydriert.Provider value={hydriert}>
        {seitengeruest}
      </HuelleHydriert.Provider>
      <EinstiegSeitenaufruf />
      {(data.isProductionHost || data.enableTrackingInPreview) && (
        <>
          <MetaPixel metaPixelId={data.metaPixelId} />
          {/*
            UpPromote hängt bewusst im SELBEN Produktions-/Vorschau-Gate wie
            das Meta-Pixel — eine Fläche, ein Tor. Das Einwilligungstor sitzt
            zusätzlich in der Komponente selbst (trackingAllowed()).
          */}
          <UpPromoteTracking />
          {/*
            FIRST-PARTY-TRICHTER (Job 20260926-growth-crystal-laden-messbar-
            und-zulauf): view_content und add_to_cart an den eigenen Pixel,
            aus denselben Hydrogen-Ereignissen, die MetaPixel liest. Bis zu
            diesem Bau fehlte die Komponente auf diesem Laden ganz; events.db
            kannte von crystal-cacao.com kein einziges Ereignis. Byte-gleich
            aus der Vorlage (K1). Sie sendet nichts selbst: qpxTrack puffert,
            und qpx.js lädt erst nach Einwilligung (qiblanco-qpx-loader.js).
            initiate_checkout feuert am Kassenknopf in CartSummary.jsx.
          */}
          <QpxCommerce />
        </>
      )}
    </Analytics.Provider>
  );
}

/**
 * DIE FEHLERSEITE — 2026-09-02 (s05) aus der Sackgasse geholt.
 *
 * DER BEFUND, gemessen am gerenderten HTML: /gibtesnicht-404 lieferte 69
 * Zeichen sichtbaren Text, den rohen Pfad in Monospace, KEINE Kopfzeile, KEINE
 * Fusszeile, KEINEN Link. Wer auf einem toten Link landete — und nach dem
 * Sortiments-Zaun aus s02 tut das jeder, der einer alten Qi-Blanco-Adresse
 * folgt —, hatte keinen Weg zurück in den Laden.
 *
 * WARUM DIE SCHABLONE DAS LAYOUT BEWUSST WEGLIESS, und warum das hier nicht
 * mehr gilt: diese ErrorBoundary fängt AUCH Fehler des root-Loaders. Rendert
 * sie dann ein Layout, das von genau diesem Loader lebt, kracht die
 * Fehlerseite selbst — man tauscht eine hässliche Seite gegen gar keine. Hier
 * ist die Gefahr entschärft, weil die Navigation seit s02 STATISCH im Code
 * steht (KAKAO_MENUE, KAKAO_FUSSMENUE) und keinen Loader braucht.
 *
 * DIE RESTGEFAHR BLEIBT UND WIRD BEHANDELT, nicht weggeredet:
 *   - `useRouteLoaderData('root')` ist in der ErrorBoundary `undefined`, wenn
 *     der root-Loader derjenige war, der geworfen hat. Alles Weitergereichte
 *     ist deshalb optional (`?.`) und darf fehlen.
 *   - Der Layout-Weg gilt NUR für eine echte Route-Antwort (404/403/…). Ein
 *     unerwarteter Ausnahmefehler behält den nackten Minimal-Render — dort ist
 *     unbekannt, was noch trägt, und ein zweiter Absturz wäre teurer als eine
 *     karge Seite.
 */
export function ErrorBoundary() {
  const error = useRouteError();
  const rootData = useRouteLoaderData('root');
  const istRouteFehler = isRouteErrorResponse(error);
  const errorStatus = istRouteFehler ? error.status : 500;

  const inhalt = istRouteFehler ? (
    <div className="route-error cc-leerzustand">
      <p className="cc-fehler-code">Fehler {errorStatus}</p>
      <h1>{errorStatus === 404 ? 'Diese Seite gibt es nicht' : 'Da ist etwas schiefgelaufen'}</h1>
      <p>
        {errorStatus === 404
          ? 'Vielleicht hat sich die Adresse geändert, vielleicht ein Tippfehler. Unseren Kakao findest du hier:'
          : 'Wir konnten die Seite gerade nicht laden. Versuch es gleich noch einmal — oder geh direkt zu unserem Kakao:'}
      </p>
      <div className="cc-knopfreihe">
        <Link className="cc-knopf" to="/">
          Unseren Kakao ansehen
        </Link>
        <Link className="cc-knopf cc-knopf--ruhig" to="/">
          Zur Startseite
        </Link>
      </div>
    </div>
  ) : null;

  if (istRouteFehler) {
    return (
      <PageLayout
        cart={rootData?.cart}
        footer={rootData?.footer}
        header={rootData?.header}
        publicStoreDomain={rootData?.publicStoreDomain ?? ''}
      >
        {inhalt}
      </PageLayout>
    );
  }

  // Unerwarteter Ausnahmefehler: bewusst ohne Layout. Siehe Kopfkommentar.
  const errorMessage =
    error instanceof Error ? error.message : 'Unbekannter Fehler';
  return (
    <div className="route-error">
      <h1>Da ist etwas schiefgelaufen</h1>
      <h2>{errorStatus}</h2>
      {errorMessage && (
        <fieldset>
          <pre>{errorMessage}</pre>
        </fieldset>
      )}
    </div>
  );
}

/** @typedef {LoaderReturnData} RootLoader */

/** @typedef {import('react-router').ShouldRevalidateFunction} ShouldRevalidateFunction */
/** @typedef {import('./+types/root').Route} Route */
/** @typedef {ReturnType<typeof useLoaderData<typeof loader>>} LoaderReturnData */
